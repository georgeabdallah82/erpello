import { Prisma } from '@prisma/client'
import { ar } from '@/lib/i18n/ar'
import { en } from '@/lib/i18n/en'
import type { MessageKey, Translate } from '@/lib/i18n'
import { MAX_CENTS } from '@/lib/money'
import { db } from '@/lib/prisma'
import { fold, parseMoney, type Problem } from '@/lib/product-sheet'
import { TIMES, readUnit, type Tx } from '@/lib/stock'
import type { Table } from '@/lib/table-file'
import type { TheirPrice } from '@/lib/their-prices'
import { userError } from '@/lib/user-error'
import { buildXlsx, type Cell } from '@/lib/xlsx'

// The price list of each supplier: what they ask for an item, by the piece or by one of its packs, and their own code for it.
// It is only what they said: what was paid is in the orders and bills, and no cost changes here.
export const MAX_PRICES = 5000
const readCode = (raw: unknown) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || null

// One person at a time changes a supplier's list.
async function heldSupplier(tx: Tx, id: string) {
  const [found] = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT "id", "name" FROM "Supplier" WHERE "id" = ${id} FOR NO KEY UPDATE`
  return found ?? (() => { throw userError('suppliers.err.gone', 404) })()
}
type Row = TheirPrice & { supplierCode: string | null }
type Known = Row & { id: string }
const keyOf = (p: { productId: string; variantId: string | null; packName: string | null }) => `${p.productId}:${p.variantId ?? ''}:${p.packName ?? ''}`
export type Outcome = { added: number; changed: number; same: number; changes: { item: string; from: number | null; to: number }[] }

// Adds what is new and changes what is different. A row without a code keeps the one there.
async function store(tx: Tx, supplierId: string, rows: (Row & { item: string })[], keepCode: boolean): Promise<Outcome> {
  const old = new Map((await tx.supplierPrice.findMany({ where: { supplierId } })).map(p => [keyOf(p), p as Known]))
  const next = rows.map(r => { const was = old.get(keyOf(r)); return { ...r, id: was?.id ?? crypto.randomUUID(), was, supplierCode: r.supplierCode ?? (keepCode ? was?.supplierCode ?? null : null) } })
  const added = next.filter(r => !r.was), changed = next.filter(r => r.was && (r.was.price !== r.price || r.was.packSize !== r.packSize || r.was.supplierCode !== r.supplierCode))
  if (old.size + added.length > MAX_PRICES) throw userError('asks.err.tooMany', 400, undefined, { max: MAX_PRICES })
  if (added.length) await tx.supplierPrice.createMany({ data: added.map(({ was: _w, item: _i, ...r }) => ({ ...r, supplierId })) })
  if (changed.length) await tx.$executeRaw`UPDATE "SupplierPrice" p SET "price" = w.price, "packSize" = w."packSize", "supplierCode" = w."supplierCode", "updatedAt" = ${new Date()} FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS w(id text, price int, "packSize" int, "supplierCode" text) WHERE p."id" = w.id`
  return { added: added.length, changed: changed.length, same: rows.length - added.length - changed.length, changes: [...added, ...changed].slice(0, 200).map(r => ({ item: r.item, from: r.was?.price ?? null, to: r.price })) }
}

// `raw`: { productId, variantId (empty: every size), pack (its name, or empty), price, code }
export async function savePrice(supplierId: string, raw: Record<string, unknown>) {
  const unit = readUnit(raw), packName = String(raw.pack ?? '') || null, price = raw.price
  if (!Number.isInteger(price) || (price as number) < 1 || (price as number) > MAX_CENTS) throw userError('asks.err.price')
  return db.$transaction(async tx => {
    const supplier = await heldSupplier(tx, supplierId)
    const product = await tx.product.findUnique({ where: { id: unit.productId }, select: { name: true, sku: true, packs: true, variants: { where: { id: unit.variantId ?? '' }, select: { sku: true } } } })
    if (!product || (unit.variantId && !product.variants.length)) throw userError('products.err.gone', 404)
    const pack = packName === null ? null : product.packs.find(p => p.name === packName)
    if (pack === undefined) throw userError('packs.err.gone', 409, undefined, { name: packName! })
    const done = await store(tx, supplierId, [{ ...unit, packName, packSize: pack?.size ?? null, price: price as number, supplierCode: readCode(raw.code), item: product.variants[0]?.sku ?? product.sku }], false)
    return { supplier: supplier.name, name: product.name, ...done }
  }, TIMES)
}
export const removePrice = (supplierId: string, id: string) => db.$transaction(async tx => {
  const supplier = await heldSupplier(tx, supplierId), price = await tx.supplierPrice.findFirst({ where: { id, supplierId }, include: { product: { select: { name: true } } } })
  if (!price) throw userError('asks.err.gone', 404)
  await tx.supplierPrice.delete({ where: { id } })
  return { supplier: supplier.name, name: price.product.name, price: price.price }
}, TIMES)

// Usable as it is: by the piece, or by a pack the product still has.
const CURRENT = Prisma.sql`(s."packName" IS NULL OR EXISTS (SELECT 1 FROM "ProductPack" k WHERE k."productId" = s."productId" AND k."name" = s."packName" AND k."size" = s."packSize"))`
const PRICE = Prisma.sql`s."productId", s."variantId", s."packName", s."packSize", s."price"`
const among = (ids: string[]) => Prisma.sql`s."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(ids)])}::jsonb))`
export const pricesOf = (supplierId: string, productIds: string[]) => db.$queryRaw<TheirPrice[]>`SELECT ${PRICE} FROM "SupplierPrice" s WHERE s."supplierId" = ${supplierId} AND ${among(productIds)} AND ${CURRENT}`
// What each product's own supplier asks for it.
export const ownPrices = (tx: Pick<Tx, '$queryRaw'>, productIds: string[]) => tx.$queryRaw<TheirPrice[]>`SELECT ${PRICE} FROM "SupplierPrice" s JOIN "Product" p ON p."id" = s."productId" JOIN "Supplier" x ON x."id" = s."supplierId" AND x."name" = p."vendor" AND x."active" WHERE ${among(productIds)} AND ${CURRENT}`

export type PriceRow = TheirPrice & { id: string; supplierCode: string | null; updatedAt: Date; name: string; size: string | null; sku: string; sizes: boolean; measure: string; current: boolean; lastPaid: number | null }
export async function priceList(supplierId: string, input: { q: string; page: number; size: number }) {
  const { q } = input, from = Prisma.sql`FROM "SupplierPrice" s JOIN "Product" p ON p."id" = s."productId" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId"
    WHERE s."supplierId" = ${supplierId} AND (${q} = '' OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0 OR strpos(lower(s."supplierCode"), lower(${q})) > 0)`
  const [{ total }] = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`, pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<PriceRow[]>`SELECT s."id", ${PRICE}, s."supplierCode", s."updatedAt", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", ${CURRENT} AS current,
      s."variantId" IS NULL AND EXISTS (SELECT 1 FROM "ProductVariant" o WHERE o."productId" = p."id") AS sizes,
      (SELECT l."unitCost" FROM "PurchaseReceiptLine" l JOIN "PurchaseReceipt" r ON r."id" = l."receiptId" JOIN "PurchaseOrder" o ON o."id" = r."purchaseOrderId" WHERE o."supplierId" = s."supplierId" AND l."productId" = s."productId" AND (s."variantId" IS NULL OR l."variantId" = s."variantId") AND l."unitCost" > 0 ORDER BY r."receivedOn" DESC, r."createdAt" DESC, l."id" LIMIT 1) AS "lastPaid"
    ${from} ORDER BY lower(p."name"), p."id", v."name" NULLS FIRST, s."packSize" NULLS FIRST, s."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total, page, pages }
}
// Who sells a product, and for how much.
export type Offer = TheirPrice & { id: string; supplierId: string; supplier: string; supplierCode: string | null; size: string | null; updatedAt: Date }
export const offersFor = (productId: string) => db.$queryRaw<Offer[]>`SELECT s."id", ${PRICE}, s."supplierId", x."name" AS supplier, s."supplierCode", v."name" AS size, s."updatedAt" FROM "SupplierPrice" s JOIN "Supplier" x ON x."id" = s."supplierId" AND x."active" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId"
  WHERE s."productId" = ${productId} AND ${CURRENT} ORDER BY v."name" NULLS FIRST, lower(x."name"), s."packSize" NULLS FIRST, s."id"`

// ---- With a spreadsheet: the list to fill in, and reading it or the supplier's own back ----
const COLUMNS: MessageKey[] = ['products.sku', 'products.barcode', 'asks.code', 'products.product', 'stock.size', 'packs.unit', 'asks.price']
export async function priceSheet(supplier: { id: string; name: string }, t: Translate) {
  // What they sell and has no price yet comes too, to fill in.
  const rows = await db.$queryRaw<{ sku: string; barcode: string | null; supplierCode: string | null; name: string; size: string | null; packName: string | null; price: number | null }[]>`
    SELECT COALESCE(v."sku", p."sku") AS sku, CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END AS barcode, s."supplierCode", p."name", v."name" AS size, s."packName", s."price" FROM "SupplierPrice" s JOIN "Product" p ON p."id" = s."productId" LEFT JOIN "ProductVariant" v ON v."id" = s."variantId" WHERE s."supplierId" = ${supplier.id} AND ${CURRENT}
    UNION ALL SELECT COALESCE(v."sku", p."sku"), CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END, NULL, p."name", v."name", NULL, NULL FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" WHERE p."vendor" = ${supplier.name} AND p."status" <> 'ARCHIVED' AND NOT EXISTS (SELECT 1 FROM "SupplierPrice" s WHERE s."supplierId" = ${supplier.id} AND s."productId" = p."id" AND (s."variantId" IS NULL OR s."variantId" = v."id") AND ${CURRENT})
    ORDER BY 4, 5 NULLS FIRST, 1, 6 NULLS FIRST LIMIT ${MAX_PRICES + 1}`
  if (rows.length > MAX_PRICES) throw userError('asks.err.tooMany', 400, undefined, { max: MAX_PRICES })
  return buildXlsx([{ name: t('asks.title'), rows: [COLUMNS.map(c => t(c)), ...rows.map((r): Cell[] => [r.sku, r.barcode, r.supplierCode, r.name, r.size, r.packName, r.price === null ? null : r.price / 100])], widths: [18, 18, 18, 36, 18, 14, 12], textColumns: [0, 1, 2] }])
}

type Item = { code: string; kind: number; productId: string; variantId: string | null; packName: string | null }
export type SheetProblem = Problem & { line: number }
// Rows without a price are left out. One wrong row stops the whole file, and each is named.
export async function importPrices(supplierId: string, table: Table): Promise<{ done: (Outcome & { supplier: string }) | null; problems: SheetProblem[] }> {
  const at = (key: MessageKey) => table.headers.findIndex(h => fold(h) === fold(en[key]) || fold(h) === fold(ar[key])), sku = at('products.sku'), barcode = at('products.barcode'), code = at('asks.code'), pack = at('packs.unit'), price = at('asks.price')
  if ((sku < 0 && barcode < 0 && code < 0) || price < 0) throw userError('asks.err.columns')
  const cell = (cells: string[], i: number) => (i < 0 ? '' : (cells[i] ?? '').trim())
  // Found by the SKU, else the barcode, else the supplier's own code.
  const rows = table.rows.map(r => { const by = [sku, barcode, code].findIndex(i => cell(r.cells, i)); return { line: r.line, by, find: by < 0 ? '' : cell(r.cells, [sku, barcode, code][by]), theirs: readCode(cell(r.cells, code)), pack: cell(r.cells, pack), price: cell(r.cells, price) } }).filter(r => r.price)
  if (!rows.length) throw userError('asks.err.noPrices')
  if (rows.length > MAX_PRICES) throw userError('asks.err.tooMany', 400, undefined, { max: MAX_PRICES })
  return db.$transaction(async tx => {
    const supplier = await heldSupplier(tx, supplierId), wanted = JSON.stringify([...new Set(rows.map(r => r.find.toLowerCase()))])
    const items = await tx.$queryRaw<Item[]>`SELECT * FROM (
        SELECT lower("sku") AS code, 0 AS kind, "id" AS "productId", NULL AS "variantId", NULL AS "packName" FROM "Product" UNION ALL SELECT lower("sku"), 0, "productId", "id", NULL FROM "ProductVariant"
        UNION ALL SELECT lower("barcode"), 1, "id", NULL, NULL FROM "Product" UNION ALL SELECT lower("barcode"), 1, "productId", "id", NULL FROM "ProductVariant" UNION ALL SELECT lower("code"), 1, "productId", "variantId", "packName" FROM "ProductBarcode"
        UNION ALL SELECT lower("supplierCode"), 2, "productId", "variantId", "packName" FROM "SupplierPrice" WHERE "supplierId" = ${supplierId}) x WHERE x.code IN (SELECT jsonb_array_elements_text(${wanted}::jsonb))`
    const byCode = new Map<string, Item[]>()
    for (const i of items) byCode.set(`${i.kind}:${i.code}`, [...(byCode.get(`${i.kind}:${i.code}`) ?? []), i])
    const packs = await tx.productPack.findMany({ where: { productId: { in: [...new Set(items.map(i => i.productId))] } } }), problems: SheetProblem[] = [], next = new Map<string, Row & { item: string }>()
    for (const r of rows) {
      const found = r.by < 0 ? [] : byCode.get(`${r.by}:${r.find.toLowerCase()}`) ?? [], units = new Set(found.map(f => `${f.productId}:${f.variantId ?? ''}`)), cents = parseMoney(r.price)
      if (r.by < 0) { problems.push({ line: r.line, key: 'asks.err.noItem' }); continue }
      if (!found.length) { problems.push({ line: r.line, key: 'asks.err.item', vars: { code: r.find } }); continue }
      // Their code can stand for a box and for a piece of the same item, but not for two items.
      if (units.size > 1) { problems.push({ line: r.line, key: 'asks.err.codeTwo', vars: { code: r.find } }); continue }
      if (cents === null || cents < 1 || cents > MAX_CENTS) { problems.push({ line: r.line, key: 'asks.err.amount', vars: { value: r.price.slice(0, 40) } }); continue }
      const [f] = found, one = fold(r.pack), single = !one || ['packs.piece', 'measure.KG', 'measure.L', 'measure.M'].some(k => one === fold(en[k as MessageKey]) || one === fold(ar[k as MessageKey]))
      // The code of a box, without saying a pack, means the box.
      if (!one && found.length > 1) { problems.push({ line: r.line, key: 'asks.err.whichPack', vars: { code: r.find } }); continue }
      const named = one ? (single ? null : r.pack) : f.packName, own = named === null ? null : packs.find(p => p.productId === f.productId && fold(p.name) === fold(named))
      if (own === undefined) { problems.push({ line: r.line, key: 'asks.err.pack', vars: { name: named!, code: r.find } }); continue }
      const row = { productId: f.productId, variantId: f.variantId, packName: own?.name ?? null, packSize: own?.size ?? null, price: cents, supplierCode: r.theirs, item: r.find }
      if (next.has(keyOf(row))) problems.push({ line: r.line, key: 'asks.err.twice', vars: { code: r.find } })
      else next.set(keyOf(row), row)
    }
    if (problems.length) return { done: null, problems }
    return { done: { supplier: supplier.name, ...await store(tx, supplierId, [...next.values()], true) }, problems }
  }, TIMES)
}
