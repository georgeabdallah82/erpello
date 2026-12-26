import type { Prisma } from '@prisma/client'
import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { COMPARE_RULES, LAST_PRICE_CHANGE_KEY, PRICE_MODES, ROUNDINGS, changeError, previewPrices, type PriceChange, type PricedItem, type PriceUndo, type PriceUndoItem } from '@/lib/bulk-prices'
import { holdProducts } from '@/lib/costs'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

const MAX_PRODUCTS = 1000

function readChange(raw: any): PriceChange {
  const mode = PRICE_MODES.find(m => m === raw?.mode)
  if (!mode) throw userError('error.invalid')
  const change: PriceChange = { mode, value: typeof raw.value === 'number' ? raw.value : NaN, rounding: ROUNDINGS.find(r => r === raw.rounding) ?? 'none', compareAt: COMPARE_RULES.find(r => r === raw.compareAt) ?? 'keep' }
  const wrong = changeError(change)
  if (wrong) throw userError(wrong)
  return change
}
async function itemsFor(scope: any): Promise<PricedItem[]> {
  const where: Prisma.ProductWhereInput = { status: { not: 'ARCHIVED' } }
  if (scope?.type === 'category') where.collections = { some: { collectionId: String(scope.value ?? '') } }
  else if (scope?.type === 'supplier') where.vendor = { equals: String(scope.value ?? ''), mode: 'insensitive' }
  else if (scope?.type !== 'all') throw userError('error.invalid')
  const products = await db.product.findMany({ where, take: MAX_PRODUCTS + 1, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, basePrice: true, compareAtPrice: true, costPrice: true, variants: { where: { price: { not: null } }, orderBy: { id: 'asc' }, select: { id: true, name: true, price: true, compareAtPrice: true, costPrice: true } } } })
  if (products.length > MAX_PRODUCTS) throw userError('prices.err.tooMany', 400, undefined, { max: MAX_PRODUCTS })
  if (!products.length) throw userError('prices.err.none')
  return products.flatMap((p): PricedItem[] => [
    { kind: 'product', id: p.id, productId: p.id, name: p.name, variant: '', price: p.basePrice, compareAt: p.compareAtPrice, cost: p.costPrice },
    ...p.variants.map(v => ({ kind: 'variant' as const, id: v.id, productId: p.id, name: p.name, variant: v.name, price: v.price!, compareAt: v.compareAtPrice, cost: v.costPrice ?? p.costPrice })),
  ])
}
// Sets many prices in two statements, each only where the price is still the one expected. Returns how many it set.
// (The source saved them one by one, which over the internet takes minutes for a large list.)
async function setPrices(tx: Prisma.TransactionClient, rows: { kind: string; id: string; productId: string; from: number; to: number; compareAt: number | null }[]) {
  await holdProducts(tx, rows.map(r => r.productId))
  const json = (kind: string) => JSON.stringify(rows.filter(r => r.kind === kind).map(r => ({ id: r.id, was: r.from, price: r.to, compare: r.compareAt })))
  const products = await tx.$executeRaw`UPDATE "Product" p SET "basePrice" = x.price, "compareAtPrice" = x.compare FROM jsonb_to_recordset(${json('product')}::jsonb) AS x(id text, was int, price int, compare int) WHERE p.id = x.id AND p."basePrice" = x.was`
  const variants = await tx.$executeRaw`UPDATE "ProductVariant" v SET price = x.price, "compareAtPrice" = x.compare FROM jsonb_to_recordset(${json('variant')}::jsonb) AS x(id text, was int, price int, compare int) WHERE v.id = x.id AND v.price = x.was`
  // So a product page open since before the change can't save the old price back over it.
  await tx.product.updateMany({ where: { id: { in: [...new Set(rows.map(r => r.productId))] } }, data: { updatedAt: new Date() } })
  return products + variants
}

// { scope, change } shows the new prices; with apply: true it saves them; { action: 'undo' } puts the last ones back.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const body = await req.json()
  if (body.action === 'undo') {
    const result = await db.$transaction(async tx => {
      const last = await tx.setting.findUnique({ where: { key: LAST_PRICE_CHANGE_KEY } })
      if (!last) throw userError('prices.err.noUndo')
      const { items } = JSON.parse(last.value) as PriceUndo
      const restored = await setPrices(tx, items.map(i => ({ ...i, from: i.newPrice, to: i.price })))
      await tx.setting.delete({ where: { key: LAST_PRICE_CHANGE_KEY } })
      return { restored, skipped: items.length - restored }
    }, { timeout: 30_000 })
    await audit(actor.id, 'product.prices_undone', 'Product', undefined, result)
    return reply(result)
  }
  const change = readChange(body.change), rows = previewPrices(await itemsFor(body.scope), change)
  const changed = rows.filter(r => r.newPrice !== r.price || r.newCompareAt !== r.compareAt)
  if (body.apply !== true) return reply({ rows: changed, unchanged: rows.length - changed.length })
  if (changed.some(r => r.problem)) throw userError('prices.err.zero')
  if (!changed.length) throw userError('prices.err.same')
  // Exactly the prices the person looked at: if any moved since, nothing is saved.
  if (body.expected !== changed.map(r => `${r.id}:${r.price}:${r.newPrice}`).join()) throw userError('prices.err.moved', 409)
  await db.$transaction(async tx => {
    if (await setPrices(tx, changed.map(r => ({ ...r, from: r.price, to: r.newPrice, compareAt: r.newCompareAt }))) !== changed.length) throw userError('prices.err.moved', 409)
    const items = changed.map(({ kind, id, productId, price, compareAt, newPrice, newCompareAt }): PriceUndoItem => ({ kind, id, productId, price, compareAt, newPrice, newCompareAt }))
    const value = JSON.stringify({ at: new Date().toISOString(), by: actor.name, change, items } satisfies PriceUndo)
    await tx.setting.upsert({ where: { key: LAST_PRICE_CHANGE_KEY }, create: { key: LAST_PRICE_CHANGE_KEY, value }, update: { value } })
  }, { timeout: 30_000 })
  await audit(actor.id, 'product.prices_changed', 'Product', undefined, { change, scope: body.scope, count: changed.length })
  return reply({ count: changed.length })
})
