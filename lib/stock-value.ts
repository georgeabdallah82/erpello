import { Prisma } from '@prisma/client'
import { COST } from '@/lib/costs'
import { inUnits, scaleOf, type Sums } from '@/lib/measures'
import type { Translate } from '@/lib/i18n'
import { db } from '@/lib/prisma'
import { carries, type Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'
import { buildXlsx } from '@/lib/xlsx'

// What the stock is worth: every item the company has, on a shelf or on its way between two, times what it costs now.
// The books' "Stock" account is kept equal to it (docs/decisions/012-average-cost.md).
export const MAX_EXPORT = 20_000
// Where the pieces are; an empty place is on the way.
const PLACES = Prisma.sql`(SELECT i."productId", i."variantId", i."locationId", i."quantity"::bigint AS n FROM "InventoryItem" i
  UNION ALL SELECT i."productId", i."variantId", NULL, i."quantity" FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT')`
export const HELD = Prisma.sql`(SELECT x."productId", x."variantId", sum(x.n)::bigint AS n FROM ${PLACES} x GROUP BY 1, 2 HAVING sum(x.n) <> 0)`

// How many, pieces and kilos apart (lib/measures.ts).
export const SUMS = (n: Prisma.Sql, measure: Prisma.Sql) => Prisma.join([['PIECE', 'pieces'], ['KG', 'KG'], ['L', 'L'], ['M', 'M']].map(([m, name]) => Prisma.sql`COALESCE(sum(${n}) FILTER (WHERE ${measure} = ${m}), 0)::float8 AS ${Prisma.raw(`"${name}"`)}`))

export const ON_THE_WAY = 'transit'
export type ValueFilter = { q: string; at: string; noCost: boolean }
export type ValueRow = Unit & { name: string; size: string | null; sku: string; quantity: number; cost: number | null; price: number; value: number; retail: number; measure: string }
export type Totals = Sums & { items: number; value: number; retail: number; noCost: number }
const TOTALS = Prisma.sql`count(*)::int AS items, ${SUMS(Prisma.sql`quantity`, Prisma.sql`measure`)}, COALESCE(sum(value), 0)::float8 AS value, COALESCE(sum(retail), 0)::float8 AS retail, count(*) FILTER (WHERE cost IS NULL)::int AS "noCost"`
const items = ({ q, at, noCost }: ValueFilter) => Prisma.sql`WITH item AS (
    SELECT h."productId", h."variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, h.n::float8 AS quantity, ${COST} AS cost, COALESCE(v."price", p."basePrice") AS price, stock_worth(h.n, COALESCE(${COST}, 0), p."measure")::float8 AS value, stock_worth(h.n, COALESCE(v."price", p."basePrice"), p."measure")::float8 AS retail, p."measure"
    FROM (SELECT x."productId", x."variantId", sum(x.n)::bigint AS n FROM ${PLACES} x WHERE ${at === '' ? Prisma.sql`true` : at === ON_THE_WAY ? Prisma.sql`x."locationId" IS NULL` : Prisma.sql`x."locationId" = ${at}`} GROUP BY 1, 2 HAVING sum(x.n) <> 0) h
      JOIN "Product" p ON p."id" = h."productId" LEFT JOIN "ProductVariant" v ON v."id" = h."variantId"
    WHERE (${q} = '' OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0 OR COALESCE(v."barcode", p."barcode") = ${q} OR ${carries(q, Prisma.sql`p."id"`, Prisma.sql`v."id"`)}) AND (NOT ${noCost} OR ${COST} IS NULL)
  )`
// The most valuable first; what has no cost comes before everything, because it needs someone.
const ORDER = Prisma.sql`ORDER BY (cost IS NULL) DESC, value DESC, lower(name), "productId", size NULLS FIRST, "variantId"`

export async function stockValue(filter: ValueFilter, page: number, size: number) {
  const from = items(filter), [totals] = await db.$queryRaw<Totals[]>`${from} SELECT ${TOTALS} FROM item`
  const pages = Math.max(1, Math.ceil(totals.items / size)), at = Math.min(pages, Math.max(1, page))
  return { totals, page: at, pages, rows: await db.$queryRaw<ValueRow[]>`${from} SELECT * FROM item ${ORDER} LIMIT ${size} OFFSET ${(at - 1) * size}` }
}
// The same by place. `id` is empty for what is on its way.
export const valueByPlace = () => db.$queryRaw<(Sums & { id: string | null; name: string | null; value: number })[]>`SELECT l."id", l."name", ${SUMS(Prisma.sql`x.n`, Prisma.sql`p."measure"`)}, COALESCE(sum(stock_worth(x.n, ${COST}, p."measure")), 0)::float8 AS value
  FROM ${PLACES} x JOIN "Product" p ON p."id" = x."productId" LEFT JOIN "ProductVariant" v ON v."id" = x."variantId" LEFT JOIN "StoreLocation" l ON l."id" = x."locationId" GROUP BY l."id", l."name" HAVING bool_or(x.n <> 0) ORDER BY (l."id" IS NULL), lower(l."name")`

export type CostRow = { id: string; at: Date; productId: string; name: string; size: string | null; oldCost: number | null; newCost: number | null; source: string; reference: string | null; orderId: string | null; billId: string | null; pieces: number | null; received: number | null; unitCost: number | null; value: number; measure: string }
export async function costChanges({ q, productId }: { q: string; productId: string }, page: number, size: number) {
  const from = Prisma.sql`FROM "ProductCostChange" c JOIN "Product" p ON p."id" = c."productId" LEFT JOIN "ProductVariant" v ON v."id" = c."variantId"
    WHERE (${productId} = '' OR c."productId" = ${productId}) AND (${q} = '' OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0)`
  const [{ total }] = await db.$queryRaw<{ total: number }[]>`SELECT count(*)::int AS total ${from}`, pages = Math.max(1, Math.ceil(total / size)), at = Math.min(pages, Math.max(1, page))
  const rows = await db.$queryRaw<CostRow[]>`SELECT c."id", c."createdAt" AS at, c."productId", p."name", p."measure", v."name" AS size, c."oldCost", c."newCost", c."source", c."reference", (SELECT r."purchaseOrderId" FROM "PurchaseReceipt" r WHERE c."source" = 'receipt' AND r."number" = c."reference") AS "orderId", (SELECT b."id" FROM "SupplierBill" b WHERE c."source" IN ('landed', 'landed_void') AND b."number" = c."reference") AS "billId",
      c."quantityOnHand" AS pieces, c."quantityReceived" AS received, c."receivedUnitCost" AS "unitCost", c."valueChange"::float8 AS value ${from} ORDER BY c."createdAt" DESC, c."id" LIMIT ${size} OFFSET ${(at - 1) * size}`
  return { rows, total, page: at, pages }
}

export async function exportStockValue(filter: ValueFilter, t: Translate) {
  const rows = await db.$queryRaw<ValueRow[]>`${items(filter)} SELECT * FROM item ${ORDER} LIMIT ${MAX_EXPORT + 1}`
  if (rows.length > MAX_EXPORT) throw userError('import.err.exportRows', 400, undefined, { max: MAX_EXPORT })
  const amount = (cents: number | null) => (cents === null ? null : cents / 100)
  const head = [t('products.sku'), t('products.product'), t('stock.size'), t('stock.quantity'), t('products.cost'), t('value.atCost'), t('products.price'), t('value.atPrice'), t('measure.by')]
  // What has no cost stays empty: a zero would read as free.
  const file = await buildXlsx([{ name: t('page.stockValue'), rows: [head, ...rows.map(r => [r.sku, r.name, r.size, inUnits(r.quantity, r.measure), amount(r.cost), r.cost === null ? null : amount(r.value), amount(r.price), amount(r.retail), scaleOf(r.measure) === 1 ? null : t(`measure.${r.measure as 'KG'}`)])], widths: [18, 34, 18, 10, 10, 14, 10, 16, 12], textColumns: [0] }])
  return { file, count: rows.length }
}
export const readValueFilter = (query: { q?: string; location?: string; nocost?: string }): ValueFilter => ({ q: String(query.q ?? '').trim().slice(0, 120), at: String(query.location ?? '').slice(0, 60), noCost: query.nocost === '1' })
