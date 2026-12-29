import { Prisma } from '@prisma/client'
import { COST } from '@/lib/costs'
import { listPrice } from '@/lib/list-price'
import { db } from '@/lib/prisma'
import { hasPermission } from '@/lib/permissions'
import { marginOf, pageOf, type Cell, type Column, type Part, type Report } from '@/lib/report'
import { getCompanyProfile } from '@/lib/company/profile'
import { vatOf } from '@/lib/vat'
import type { Context } from '@/lib/reports/sales'
import { carries } from '@/lib/stock'
import type { TheirPrice } from '@/lib/their-prices'

// What everything sells for: the normal price beside what each price list makes of it; and how the normal prices changed.
export type PriceFilter = { view: 'now' | 'changes'; q: string }
export const readPriceFilter = (query: Record<string, unknown>): PriceFilter => ({ view: query.view === 'changes' ? 'changes' : 'now', q: String(query.q ?? '').trim().slice(0, 120) })
const found = (q: string) => Prisma.sql`(${q} = '' OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0 OR COALESCE(v."barcode", p."barcode") = ${q} OR ${carries(q, Prisma.sql`p."id"`, Prisma.sql`v."id"`)})`
export async function priceReport(f: PriceFilter, { t, user, zone }: Context, part: Part): Promise<Report> {
  const opens = hasPermission(user, 'products.view'), costs = hasPermission(user, 'stockValue.view'), lists = hasPermission(user, 'priceLists.view') ? await db.priceList.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, discountBps: true } }) : []
  const item: Column[] = [{ label: t('products.product'), kind: 'text' }, { label: t('stock.size'), kind: 'text', wide: 14 }, { label: t('products.sku'), kind: 'code' }], cash = (label: string): Column => ({ label, kind: 'money' })
  const what = (r: { id: string; name: string; size: string | null; sku: string }): Cell[] => [{ v: r.name, href: opens ? `/admin/products/${r.id}` : undefined }, { v: r.size }, { v: r.sku }]
  if (f.view === 'changes') {
    const from = Prisma.sql`FROM "ProductPriceChange" h JOIN "Product" p ON p."id" = h."productId" LEFT JOIN "ProductVariant" v ON v."id" = h."variantId" WHERE ${found(f.q)}`, [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, { page, pages } = pageOf(n, part)
    const rows = await db.$queryRaw<{ id: string; name: string; size: string | null; sku: string; at: string; old: number | null; new: number | null }[]>`SELECT p."id", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, to_char((h."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS at, h."oldPrice" AS old, h."newPrice" AS new ${from} ORDER BY h."createdAt" DESC, h."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
    return { count: n, page, pages, total: null, notes: [t('reports.prices.changes.note')], columns: [{ label: t('common.date'), kind: 'day' }, ...item, cash(t('reports.before')), cash(t('reports.after')), cash(t('reports.difference'))], rows: rows.map(r => [{ v: r.at }, ...what(r), { v: r.old }, { v: r.new }, { v: r.old === null || r.new === null ? null : r.new - r.old, bad: r.old !== null && r.new !== null && r.new < r.old }]) }
  }
  const from = Prisma.sql`FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" WHERE p."status" = 'ACTIVE' AND ${found(f.q)}`, [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, { page, pages } = pageOf(n, part)
  const rows = await db.$queryRaw<{ id: string; variantId: string | null; name: string; size: string | null; sku: string; measure: string; price: number; cost: number | null; bps: number }[]>`SELECT p."id", v."id" AS "variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", (SELECT x."bps" FROM "Tax" x WHERE x."id" = COALESCE(p."taxId", 'vat')) AS bps, COALESCE(v."price", p."basePrice") AS price, ${COST} AS cost ${from} ORDER BY lower(p."name"), p."id", v."name", v."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
  // By the piece or the kilo; a pack's own price is on the price list's page.
  const set = lists.length && rows.length ? await db.$queryRaw<(TheirPrice & { list: string })[]>`SELECT s."priceListId" AS list, s."productId", s."variantId", s."packName", s."packSize", s."price" FROM "PriceListItem" s WHERE s."packName" IS NULL AND s."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(rows.map(r => r.id))])}::jsonb))` : []
  // Compared with the cost without the VAT that is in it: that part isn't the company's.
  const { pricesWithVat } = await getCompanyProfile(), net = (r: typeof rows[number], price: number) => price - (pricesWithVat ? vatOf(price, r.bps, true) : 0)
  const byItem = Map.groupBy(set, s => `${s.list}:${s.productId}`)
  return { count: n, page, pages, total: null, notes: [t('reports.prices.note')], columns: [...item, ...(costs ? [cash(t('products.cost'))] : []), cash(t('reports.prices.normal')), ...(costs ? [{ label: t('reports.margin'), kind: 'percent' as const }] : []), ...lists.map(l => cash(l.name))],
    rows: rows.map(r => [...what(r), ...(costs ? [{ v: r.cost }] : []), { v: r.price, measure: r.measure }, ...(costs ? [{ v: r.cost === null ? null : marginOf(net(r, r.price), r.cost), bad: r.cost !== null && net(r, r.price) < r.cost }] : []), ...lists.map(l => { const p = listPrice({ ...l, items: byItem.get(`${l.id}:${r.id}`) ?? [] }, { productId: r.id, variantId: r.variantId, own: r.price, measure: r.measure }); return { v: p.price, bad: costs && r.cost !== null && net(r, p.price) < r.cost } })]) }
}
