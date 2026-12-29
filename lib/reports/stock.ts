import { Prisma } from '@prisma/client'
import { COST } from '@/lib/costs'
import { daysIn, rangeOf, type Range } from '@/lib/date-range'
import type { Sums } from '@/lib/measures'
import { CATEGORY_NAMES } from '@/lib/categories-server'
import { db } from '@/lib/prisma'
import { hasPermission } from '@/lib/permissions'
import { daysLeft, marginOf, pageOf, type Cell, type Column, type Part, type Report } from '@/lib/report'
import { LINES } from '@/lib/reports/lines'
import { salesLink, unpriced, type Context } from '@/lib/reports/sales'
import { carries } from '@/lib/stock'
import { HELD } from '@/lib/stock-value'

// How the stock works: what there is and what it is worth now, what of it was sold in these days, and how long the rest lasts.
export const SOON = 14
export type StockFilter = Range & { by: 'product' | 'category'; q: string; show: '' | 'still' | 'soon' }
export const readStockFilter = (query: Record<string, unknown>, today: string): StockFilter => ({ ...rangeOf(query as { from?: string; to?: string }, today), by: query.by === 'category' ? 'category' : 'product', q: String(query.q ?? '').trim().slice(0, 120), show: query.show === 'still' ? 'still' : query.show === 'soon' ? 'soon' : '' })
type Row = { id: string; variantId: string | null; name: string | null; size: string | null; sku: string | null; measure: string; stock: number; sold: number; value: number; net: number; cost: number; last: string | null; items: number }
type Total = { n: number; value: number; net: number; cost: number; unknown: number }
// Pieces and kilos apart, together in one value.
const KINDS = (n: Prisma.Sql) => Prisma.sql`jsonb_build_object(${Prisma.join([['pieces', 'PIECE'], ['KG', 'KG'], ['L', 'L'], ['M', 'M']].map(([name, m]) => Prisma.sql`${name}::text, COALESCE(sum(${n}) FILTER (WHERE i."measure" = ${m}), 0)`))})`
// Each item, or size: "stock" and "sold" in its own unit.
const ITEMS = (f: StockFilter, zone: string) => Prisma.sql`WITH l AS (SELECT z."productId", z."variantId", sum(z.n) AS sold, sum(z.net) AS net, sum(z.cost) AS cost, count(*) FILTER (WHERE z."noCost") AS unknown FROM ${LINES([f], zone)} z WHERE z."productId" IS NOT NULL GROUP BY 1, 2),
  i AS (SELECT p."id", v."id" AS "variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", p."status"::text AS status, COALESCE(h.n, 0)::float8 AS stock, COALESCE(l.sold, 0)::float8 AS sold, COALESCE(stock_worth(h.n, COALESCE(${COST}, 0), p."measure"), 0)::float8 AS value, COALESCE(l.net, 0)::float8 AS net, COALESCE(l.cost, 0)::float8 AS cost, COALESCE(l.unknown, 0) AS unknown
    FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" LEFT JOIN ${HELD} h ON h."productId" = p."id" AND h."variantId" IS NOT DISTINCT FROM v."id" LEFT JOIN l ON l."productId" = p."id" AND l."variantId" IS NOT DISTINCT FROM v."id"
    WHERE (p."trackInventory" OR l."productId" IS NOT NULL) AND (p."status" = 'ACTIVE' OR h.n <> 0 OR l."productId" IS NOT NULL) AND (${f.q} = '' OR strpos(lower(p."name"), lower(${f.q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${f.q})) > 0 OR COALESCE(v."barcode", p."barcode") = ${f.q} OR ${carries(f.q, Prisma.sql`p."id"`, Prisma.sql`v."id"`)}))`
export async function stockReport(f: StockFilter, { t, user, zone }: Context, part: Part): Promise<Report> {
  const days = daysIn(f), items = ITEMS(f, zone), show = salesLink({ ...f, by: 'customer', field: '', compare: '', keep: {} }), opens = hasPermission(user, 'products.view')
  const text = (label: string, wide = 30): Column => ({ label, kind: 'text', wide }), cash = (label: string): Column => ({ label, kind: 'money' })
  const figures = (r: { value: number; net: number; cost: number }): Cell[] => [{ v: r.value }, { v: r.net }, { v: r.net - r.cost, bad: r.net < r.cost }, { v: marginOf(r.net, r.cost) }], heads = [cash(t('reports.stock.value')), cash(t('reports.net')), cash(t('reports.profit')), { label: t('reports.margin'), kind: 'percent' as const }]
  if (f.by === 'category') {
    // An item in two categories is in both; the total has it once.
    const rows = await db.$queryRaw<(Row & { stocks: Sums; solds: Sums })[]>`${items} SELECT COALESCE(k."id", '-') AS id, k."name", count(*)::int AS items, ${KINDS(Prisma.sql`i.stock`)} AS stocks, ${KINDS(Prisma.sql`i.sold`)} AS solds, sum(i.value)::float8 AS value, sum(i.net)::float8 AS net, sum(i.cost)::float8 AS cost FROM i LEFT JOIN "CollectionProduct" kp ON kp."productId" = i."id" LEFT JOIN ${CATEGORY_NAMES} k ON k."id" = kp."collectionId" GROUP BY k."id", k."name" ORDER BY net DESC, value DESC, lower(k."name")`
    const [all] = await db.$queryRaw<(Total & { stocks: Sums; solds: Sums })[]>`${items} SELECT count(*)::int AS n, ${KINDS(Prisma.sql`i.stock`)} AS stocks, ${KINDS(Prisma.sql`i.sold`)} AS solds, COALESCE(sum(i.value), 0)::float8 AS value, COALESCE(sum(i.net), 0)::float8 AS net, COALESCE(sum(i.cost), 0)::float8 AS cost, COALESCE(sum(i.unknown), 0)::int AS unknown FROM i`
    return { count: rows.length, page: 1, pages: 1, notes: [t('reports.note.category')], ...unpriced(t, all.unknown), columns: [text(t('products.category')), { label: t('reports.stock.items'), kind: 'count' }, { label: t('reports.stock.now'), kind: 'qty' }, { label: t('reports.stock.sold'), kind: 'qty' }, ...heads],
      rows: rows.map(r => [{ v: r.name ?? t('reports.none'), href: salesLink({ ...f, by: 'product', field: '', compare: '', keep: { category: r.id } }) }, { v: r.items }, { sums: r.stocks }, { sums: r.solds }, ...figures(r)]), total: rows.length ? [{ v: t('books.total') }, { v: all.n }, { sums: all.stocks }, { sums: all.solds }, ...figures(all)] : null }
  }
  const only = f.show === 'still' ? Prisma.sql`WHERE i.stock > 0 AND i.sold <= 0` : f.show === 'soon' ? Prisma.sql`WHERE i.sold > 0 AND i.stock * ${days}::float8 / i.sold <= ${SOON}::float8` : Prisma.empty
  const [all] = await db.$queryRaw<Total[]>`${items} SELECT count(*)::int AS n, COALESCE(sum(i.value), 0)::float8 AS value, COALESCE(sum(i.net), 0)::float8 AS net, COALESCE(sum(i.cost), 0)::float8 AS cost, COALESCE(sum(i.unknown), 0)::int AS unknown FROM i ${only}`, { page, pages } = pageOf(all.n, part)
  const order = f.show === 'still' ? Prisma.sql`i.value DESC` : f.show === 'soon' ? Prisma.sql`i.stock / i.sold` : Prisma.sql`i.net DESC, i.value DESC`
  const rows = await db.$queryRaw<Row[]>`${items} SELECT i.*, (SELECT to_char(max((m."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${zone}), 'YYYY-MM-DD') FROM "InventoryItem" h JOIN "InventoryMovement" m ON m."inventoryId" = h."id" AND m."type" = 'SALE_FULFILLMENT' WHERE h."productId" = i."id" AND h."variantId" IS NOT DISTINCT FROM i."variantId") AS last FROM i ${only} ORDER BY ${order}, lower(i."name"), i."id", i.size NULLS FIRST, i."variantId" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
  return { count: all.n, page, pages, notes: [t('reports.stock.note', { n: days })], ...unpriced(t, all.unknown), columns: [text(t('products.product')), text(t('stock.size'), 14), { label: t('products.sku'), kind: 'code' }, { label: t('reports.stock.now'), kind: 'qty' }, { label: t('reports.stock.sold'), kind: 'qty' }, { label: t('reports.stock.left'), kind: 'count' }, ...heads, { label: t('reports.last'), kind: 'day' }],
    rows: rows.map(r => { const left = daysLeft(r.stock, r.sold, days); return [{ v: r.name, href: opens ? `/admin/products/${r.id}` : undefined }, { v: r.size }, { v: r.sku }, { v: r.stock, measure: r.measure, bad: r.stock <= 0 }, { v: r.sold, measure: r.measure, href: r.sold ? `${show}&product=${encodeURIComponent(r.id)}` : undefined }, { v: left, bad: left !== null && left <= SOON }, ...figures(r), { v: r.last }] }),
    total: all.n ? [{ v: t('books.total') }, {}, {}, {}, {}, {}, ...figures(all), {}] : null }
}
