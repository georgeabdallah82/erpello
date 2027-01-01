import type { Prisma } from '@prisma/client'
import { day, readDay } from '@/lib/batches'
import { categories } from '@/lib/categories-server'
import { hasFeature } from '@/lib/company/features'
import { db } from '@/lib/prisma'
import { ALL_DAYS, PROMO_KINDS, WHOLE_DAY, type Promo, type PromoKind } from '@/lib/promotions'
import { TIMES, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Promotions: made here, worked out by lib/promotions.ts. One is never deleted, only turned off: receipts carry its name.
const FULL = { items: true } satisfies Prisma.PromotionInclude
type Row = Prisma.PromotionGetPayload<{ include: typeof FULL }>
const MAX_THINGS = 500
const asPromo = (p: Row): Promo => ({ id: p.id, name: p.name, kind: p.kind as PromoKind, percentBps: p.percentBps, buyCount: p.buyCount, getCount: p.getCount, everything: p.everything, products: p.items.flatMap(i => i.productId ?? []).sort(), categories: p.items.flatMap(i => i.collectionId ?? []).sort(), startsOn: p.startsOn ? day(p.startsOn) : '', endsOn: p.endsOn ? day(p.endsOn) : '', days: p.days, fromMinute: p.fromMinute, toMinute: p.toMinute })
// What the till goes by.
export const promosNow = async (tx: Pick<Tx, 'promotion'> = db) => !await hasFeature('promotions') ? [] : (await tx.promotion.findMany({ where: { active: true }, include: FULL, orderBy: { id: 'asc' } })).map(asPromo)

const count = (raw: unknown) => { if (!Number.isInteger(raw) || (raw as number) < 1 || (raw as number) > 100) throw userError('promos.err.counts'); return raw as number }
const dayOr = (raw: unknown) => { if (!raw) return null; const d = readDay(raw); if (!d) throw userError('error.invalid'); return d }
const list = (raw: unknown) => [...new Set((Array.isArray(raw) ? raw : []).map(String))]
function read(raw: Record<string, unknown>) {
  const name = String(raw.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim(), kind = PROMO_KINDS.find(k => k === raw.kind), percent = Number(raw.percent ?? 0), percentBps = Math.round(percent * 100), everything = raw.everything === true, startsOn = dayOr(raw.startsOn), endsOn = dayOr(raw.endsOn), days = raw.days ?? ALL_DAYS, fromMinute = raw.fromMinute ?? 0, toMinute = raw.toMinute ?? WHOLE_DAY
  const products = everything ? [] : list(raw.products), categories = everything ? [] : list(raw.categories)
  if (name.length < 2) throw userError('promos.err.name')
  if (!kind) throw userError('error.invalid')
  if (!(percentBps >= 1 && percentBps <= 10_000)) throw userError('promos.err.percent')
  if (!everything && !products.length && !categories.length) throw userError('promos.err.items')
  if (products.length + categories.length > MAX_THINGS) throw userError('promos.err.many', 400, undefined, { max: MAX_THINGS })
  if (startsOn && endsOn && startsOn > endsOn) throw userError('coupons.err.days')
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > ALL_DAYS) throw userError('promos.err.days')
  if (!Number.isInteger(fromMinute) || !Number.isInteger(toMinute) || (fromMinute as number) < 0 || (toMinute as number) > WHOLE_DAY || (fromMinute as number) >= (toMinute as number)) throw userError('promos.err.hours')
  return { data: { name, kind, percentBps, buyCount: kind === 'BUY_GET' ? count(raw.buyCount) : null, getCount: kind === 'BUY_GET' ? count(raw.getCount) : null, everything, startsOn, endsOn, days: days as number, fromMinute: fromMinute as number, toMinute: toMinute as number, active: raw.active !== false }, products, categories }
}
export async function savePromotion(id: string | null, raw: Record<string, unknown>) {
  const { data, products, categories } = read(raw)
  return db.$transaction(async tx => {
    if (await tx.product.count({ where: { id: { in: products } } }) !== products.length || await tx.collection.count({ where: { id: { in: categories } } }) !== categories.length) throw userError('products.err.gone', 404)
    const items = [...products.map(productId => ({ productId })), ...categories.map(collectionId => ({ collectionId }))]
    if (!id) return tx.promotion.create({ data: { ...data, items: { create: items } } })
    if (!(await tx.$queryRaw<unknown[]>`SELECT 1 AS ok FROM "Promotion" WHERE "id" = ${id} FOR UPDATE`).length) throw userError('promos.err.gone', 404)
    await tx.promotionItem.deleteMany({ where: { promotionId: id } })
    return tx.promotion.update({ where: { id }, data: { ...data, items: { create: items } } })
  }, TIMES)
}
export async function promotionList() {
  const paths = new Map((await categories()).map(c => [c.id, c.path]))
  const [rows, used] = await Promise.all([db.promotion.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }], take: 500, include: { items: { include: { product: { select: { id: true, name: true } }, collection: { select: { id: true, name: true } } } } } }), db.$queryRaw<{ id: string; sales: number; given: number }[]>`SELECT "promotionId" AS id, count(DISTINCT "orderId")::int AS sales, sum("promoOff")::float8 AS given FROM "OrderItem" WHERE "promotionId" IS NOT NULL GROUP BY 1`]), of = new Map(used.map(u => [u.id, u]))
  return rows.map(p => ({ ...asPromo(p), active: p.active, named: p.items.flatMap(i => (i.product ? [{ id: i.product.id, name: i.product.name }] : [])), groups: p.items.flatMap(i => (i.collection ? [paths.get(i.collection.id) ?? i.collection.name] : [])), sales: of.get(p.id)?.sales ?? 0, given: of.get(p.id)?.given ?? 0 }))
}
export type PromotionRow = Awaited<ReturnType<typeof promotionList>>[number]
