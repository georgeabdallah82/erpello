import { Prisma } from '@prisma/client'
import { COST } from '@/lib/costs'
import type { MessageKey, Translate } from '@/lib/i18n'
import { listPrice, type ListForPricing } from '@/lib/list-price'
import { MAX_CENTS } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import { matchPrices, readPriceTable, type SheetProblem } from '@/lib/price-sheet'
import { db } from '@/lib/prisma'
import { TIMES, readUnit, type Tx, type Unit } from '@/lib/stock'
import type { Table } from '@/lib/table-file'
import type { TheirPrice } from '@/lib/their-prices'
import { userError } from '@/lib/user-error'
import { buildXlsx, type Cell } from '@/lib/xlsx'

// Special prices for chosen customers, or for everyone in a group. A list is a percentage off everything, prices of its own
// for some items, or both (lib/list-price.ts). A list that is off prices nothing.
export const MAX_ITEMS = 10_000
type Input = { name: string; discountBps: number; customerTagId: string | null; active: boolean }
export function readPriceList(raw: unknown): Input {
  const x = (raw ?? {}) as Record<string, unknown>, name = String(x.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim(), n = x.discountPercent == null || x.discountPercent === '' ? 0 : Number(x.discountPercent), discountBps = Math.round(n * 100)
  if (name.length < 2) throw userError('lists.err.name')
  if (!Number.isFinite(n) || discountBps < 0 || discountBps > 9000 || Math.abs(discountBps - n * 100) > 1e-6) throw userError('lists.err.percent')
  return { name, discountBps, customerTagId: String(x.groupId ?? '') || null, active: x.active !== false }
}
const refuse = (e: unknown, name: string): never => {
  const code = e instanceof Prisma.PrismaClientKnownRequestError ? e.code : ''
  throw code === 'P2002' ? userError('lists.err.taken', 409, undefined, { name }) : code === 'P2003' ? userError('customers.err.group', 409) : code === 'P2025' ? userError('lists.err.gone', 404) : e
}
export const createPriceList = (actorId: string, input: Input) => db.priceList.create({ data: { ...input, createdById: actorId } }).catch(e => refuse(e, input.name))
export async function updatePriceList(id: string, input: Input) {
  const before = await db.priceList.findUnique({ where: { id } }) ?? (() => { throw userError('lists.err.gone', 404) })()
  return { before, now: await db.priceList.update({ where: { id }, data: input }).catch(e => refuse(e, input.name)) }
}
// Its customers go back to their group's list, or to the normal prices.
export const deletePriceList = (id: string) => db.$transaction(async tx => {
  const { name } = await heldList(tx, id), [customers, items] = [await tx.customer.count({ where: { priceListId: id } }), await tx.priceListItem.count({ where: { priceListId: id } })]
  await tx.priceList.delete({ where: { id } })
  return { name, customers, items }
}, TIMES)
export const priceLists = () => db.priceList.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { group: { select: { value: true } }, _count: { select: { items: true, customers: true } } } })

// ---- What a customer pays ----
// The list chosen for them, while it is on; else the first by name of the lists that are on for one of their groups.
type Chosen = { id: string; name: string; discountBps: number; own: boolean }
export async function listOf(customerId: string, tx: Pick<Tx, '$queryRaw'> = db): Promise<Chosen | null> {
  const [list] = await tx.$queryRaw<Chosen[]>`SELECT l."id", l."name", l."discountBps", l."id" = c."priceListId" IS TRUE AS own FROM "Customer" c JOIN "PriceList" l ON l."active" AND (l."id" = c."priceListId" OR EXISTS (SELECT 1 FROM "CustomerTagMember" m WHERE m."customerId" = c."id" AND m."tagId" = l."customerTagId"))
    WHERE c."id" = ${customerId} ORDER BY own DESC, lower(l."name"), l."id" LIMIT 1`
  return list ?? null
}
// Usable as it is: by the piece, or by a pack the product still has.
const CURRENT = Prisma.sql`(s."packName" IS NULL OR EXISTS (SELECT 1 FROM "ProductPack" k WHERE k."productId" = s."productId" AND k."name" = s."packName" AND k."size" = s."packSize"))`
export async function pricesFor(customerId: string | null, productIds: string[], tx: Pick<Tx, '$queryRaw'> = db): Promise<ListForPricing | null> {
  const list = customerId ? await listOf(customerId, tx) : null
  if (!list) return null
  const items = await tx.$queryRaw<TheirPrice[]>`SELECT s."productId", s."variantId", s."packName", s."packSize", s."price" FROM "PriceListItem" s WHERE s."priceListId" = ${list.id} AND s."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(productIds)])}::jsonb)) AND ${CURRENT}`
  return { id: list.id, name: list.name, discountBps: list.discountBps, items }
}
export async function itemOf(unit: Unit) {
  const p = await db.product.findUnique({ where: { id: unit.productId }, select: { name: true, basePrice: true, measure: true, packs: { select: { name: true, size: true }, orderBy: { size: 'asc' } }, variants: { where: { id: unit.variantId ?? '' }, select: { name: true, price: true } } } }), v = p?.variants[0]
  if (!p || (unit.variantId && !v)) throw userError('products.err.gone', 404)
  return { ...unit, name: p.name, size: v?.name ?? null, own: v?.price ?? p.basePrice, measure: p.measure, packs: p.packs }
}
export type Priced = { name: string; size: string | null; measure: string; list: string | null; prices: { pack: Pack | null; own: number; price: number; from: 'own' | 'list' | 'discount' }[] }
// One item, by the piece and by each of its packs, for the customer's page.
export async function whatTheyPay(customerId: string, unit: Unit): Promise<Priced> {
  if (!await db.customer.count({ where: { id: customerId } })) throw userError('customers.err.gone', 404)
  const item = await itemOf(unit), list = await pricesFor(customerId, [unit.productId])
  return { name: item.name, size: item.size, measure: item.measure, list: list?.name ?? null, prices: [null, ...item.packs].map(pack => ({ pack, own: listPrice(null, item, pack).price, ...listPrice(list, item, pack) })) }
}

// ---- The prices on a list ----
// One person at a time changes a list.
async function heldList(tx: Tx, id: string) {
  const [found] = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT "id", "name" FROM "PriceList" WHERE "id" = ${id} FOR NO KEY UPDATE`
  return found ?? (() => { throw userError('lists.err.gone', 404) })()
}
const keyOf = (p: { productId: string; variantId: string | null; packName: string | null }) => `${p.productId}:${p.variantId ?? ''}:${p.packName ?? ''}`
export type Outcome = { added: number; changed: number; same: number; changes: { item: string; from: number | null; to: number }[] }
async function store(tx: Tx, priceListId: string, rows: (TheirPrice & { item: string })[]): Promise<Outcome> {
  const old = new Map((await tx.priceListItem.findMany({ where: { priceListId } })).map(p => [keyOf(p), p]))
  const next = rows.map(r => ({ id: old.get(keyOf(r))?.id ?? crypto.randomUUID(), productId: r.productId, variantId: r.variantId, packName: r.packName, packSize: r.packSize, price: r.price, item: r.item, was: old.get(keyOf(r)) }))
  const added = next.filter(r => !r.was), changed = next.filter(r => r.was && (r.was.price !== r.price || r.was.packSize !== r.packSize))
  if (old.size + added.length > MAX_ITEMS) throw userError('asks.err.tooMany', 400, undefined, { max: MAX_ITEMS })
  if (added.length) await tx.priceListItem.createMany({ data: added.map(({ was: _w, item: _i, ...r }) => ({ ...r, priceListId })) })
  if (changed.length) await tx.$executeRaw`UPDATE "PriceListItem" p SET "price" = w.price, "packSize" = w."packSize", "updatedAt" = ${new Date()} FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS w(id text, price int, "packSize" int) WHERE p."id" = w.id`
  return { added: added.length, changed: changed.length, same: rows.length - added.length - changed.length, changes: [...added, ...changed].slice(0, 200).map(r => ({ item: r.item, from: r.was?.price ?? null, to: r.price })) }
}
// `raw`: { productId, variantId (empty: every size), pack (its name, or empty), price }
export async function setListPrice(listId: string, raw: Record<string, unknown>) {
  const unit = readUnit(raw), packName = String(raw.pack ?? '') || null, price = raw.price
  if (!Number.isInteger(price) || (price as number) < 1 || (price as number) > MAX_CENTS) throw userError('lists.err.price')
  return db.$transaction(async tx => {
    const list = await heldList(tx, listId), product = await tx.product.findUnique({ where: { id: unit.productId }, select: { name: true, sku: true, packs: true, variants: { where: { id: unit.variantId ?? '' }, select: { sku: true } } } })
    if (!product || (unit.variantId && !product.variants.length)) throw userError('products.err.gone', 404)
    const pack = packName === null ? null : product.packs.find(p => p.name === packName)
    if (pack === undefined) throw userError('packs.err.gone', 409, undefined, { name: packName! })
    return { list: list.name, name: product.name, ...await store(tx, listId, [{ ...unit, packName, packSize: pack?.size ?? null, price: price as number, item: product.variants[0]?.sku ?? product.sku }]) }
  }, TIMES)
}
export const removeListPrice = (listId: string, id: string) => db.$transaction(async tx => {
  const list = await heldList(tx, listId), item = await tx.priceListItem.findFirst({ where: { id, priceListId: listId }, include: { product: { select: { name: true } } } })
  if (!item) throw userError('asks.err.gone', 404)
  await tx.priceListItem.delete({ where: { id } })
  return { list: list.name, name: item.product.name, price: item.price }
}, TIMES)

export type ListRow = TheirPrice & { id: string; name: string; size: string | null; sku: string; sizes: boolean; measure: string; own: number; cost: number | null; current: boolean }
export async function listItems(listId: string, input: { q: string; page: number; size: number }) {
  const { q } = input, from = Prisma.sql`FROM "PriceListItem" s JOIN "Product" p ON p."id" = s."productId" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId" WHERE s."priceListId" = ${listId} AND (${q} = '' OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0)`
  const [{ total }] = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`, pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<ListRow[]>`SELECT s."id", s."productId", s."variantId", s."packName", s."packSize", s."price", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", COALESCE(v."price", p."basePrice") AS own, ${COST} AS cost, ${CURRENT} AS current, s."variantId" IS NULL AND EXISTS (SELECT 1 FROM "ProductVariant" o WHERE o."productId" = p."id") AS sizes
    ${from} ORDER BY lower(p."name"), p."id", v."name" NULLS FIRST, s."packSize" NULLS FIRST, s."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total, page, pages }
}

// ---- With a spreadsheet ----
const COLUMNS: MessageKey[] = ['products.sku', 'products.barcode', 'products.product', 'stock.size', 'lists.unit', 'lists.normal', 'lists.price']
export async function listSheet(list: { id: string }, t: Translate) {
  // Everything on sale that has no price on the list comes too, to fill in.
  const rows = await db.$queryRaw<{ sku: string; barcode: string | null; name: string; size: string | null; packName: string | null; packSize: number | null; own: number; price: number | null; measure: string }[]>`
    SELECT COALESCE(v."sku", p."sku") AS sku, CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END AS barcode, p."name", v."name" AS size, s."packName", s."packSize", COALESCE(v."price", p."basePrice") AS own, s."price", p."measure" FROM "PriceListItem" s JOIN "Product" p ON p."id" = s."productId" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId" WHERE s."priceListId" = ${list.id} AND ${CURRENT}
    UNION ALL SELECT COALESCE(v."sku", p."sku"), CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END, p."name", v."name", NULL, NULL, COALESCE(v."price", p."basePrice"), NULL, p."measure" FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" WHERE p."status" = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "PriceListItem" s WHERE s."priceListId" = ${list.id} AND s."productId" = p."id" AND (s."variantId" IS NULL OR s."variantId" = v."id") AND ${CURRENT})
    ORDER BY 3, 4 NULLS FIRST, 1, 6 NULLS FIRST LIMIT ${MAX_ITEMS + 1}`
  if (rows.length > MAX_ITEMS) throw userError('asks.err.tooMany', 400, undefined, { max: MAX_ITEMS })
  const own = (r: typeof rows[number]) => listPrice(null, { productId: '', variantId: null, own: r.own, measure: r.measure }, r.packName ? { name: r.packName, size: r.packSize! } : null).price / 100
  return buildXlsx([{ name: t('page.priceLists'), rows: [COLUMNS.map(c => t(c)), ...rows.map((r): Cell[] => [r.sku, r.barcode, r.name, r.size, r.packName, own(r), r.price === null ? null : r.price / 100])], widths: [18, 18, 36, 18, 14, 14, 14], textColumns: [0, 1] }])
}
export async function importList(listId: string, table: Table): Promise<{ done: (Outcome & { list: string }) | null; problems: SheetProblem[] }> {
  const sheet = readPriceTable(table, { price: 'lists.price', pack: 'lists.unit', columnsError: 'lists.err.columns' }, MAX_ITEMS)
  return db.$transaction(async tx => {
    const list = await heldList(tx, listId), { rows, problems } = await matchPrices(tx, sheet, { noItem: 'lists.err.noItem', whichPack: 'asks.err.whichPack' })
    return { done: problems.length ? null : { list: list.name, ...await store(tx, listId, rows) }, problems }
  }, TIMES)
}
