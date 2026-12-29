import { Prisma } from '@prisma/client'
import { rangeBefore, rangeOf, shiftDays, endOfMonth, type Range } from '@/lib/date-range'
import { formatMonth, type Locale, type MessageKey } from '@/lib/i18n'
import type { Sums } from '@/lib/measures'
import { hasPermission, type PermissionSubject } from '@/lib/permissions'
import { CATEGORY_NAMES, categories } from '@/lib/categories-server'
import { db } from '@/lib/prisma'
import { changeOf, marginOf, pageOf, type Cell, type Column, type Part, type Report, type Say } from '@/lib/report'
import { LINES } from '@/lib/reports/lines'
import { SUMS } from '@/lib/stock-value'

// What was sold, by anything: a day, a customer, an item, a category... Each has the key its rows are told apart by, and the name shown.
type Way = { label: MessageKey; key: Prisma.Sql; name: Prisma.Sql; join?: Prisma.Sql }
const day = (unit: string) => ({ key: Prisma.sql`to_char(date_trunc(${unit}, l.day::timestamp), 'YYYY-MM-DD')`, name: Prisma.sql`NULL::text` })
const SOLD_AS = Prisma.sql`COALESCE(l."productId", 'words:' || l.words)`
export const WAYS = {
  day: { label: 'reports.by.day', ...day('day') }, week: { label: 'reports.by.week', ...day('week') }, month: { label: 'reports.by.month', ...day('month') }, quarter: { label: 'reports.by.quarter', ...day('quarter') }, year: { label: 'reports.by.year', ...day('year') },
  document: { label: 'reports.by.document', key: Prisma.sql`l.ref`, name: Prisma.sql`l.number` },
  customer: { label: 'invoices.customer', key: Prisma.sql`l.customer`, name: Prisma.sql`c."name"` },
  town: { label: 'customers.city', key: Prisma.sql`lower(a."city")`, name: Prisma.sql`a."city"`, join: Prisma.sql`LEFT JOIN LATERAL (SELECT NULLIF(btrim(z."city"), '') AS city FROM "Address" z WHERE z."customerId" = l.customer ORDER BY z."isDefault" DESC, z."createdAt", z."id" LIMIT 1) a ON true` },
  product: { label: 'products.product', key: SOLD_AS, name: Prisma.sql`COALESCE(p."name", l.words)` },
  size: { label: 'reports.by.size', key: Prisma.sql`${SOLD_AS} || ':' || COALESCE(l."variantId", '')`, name: Prisma.sql`COALESCE(p."name", l.words) || COALESCE(' \u00b7 ' || v."name", '')` },
  // An item in two categories counts in both; the total counts it once.
  category: { label: 'products.category', key: Prisma.sql`k."id"`, name: Prisma.sql`k."name"`, join: Prisma.sql`LEFT JOIN "CollectionProduct" kp ON kp."productId" = l."productId" LEFT JOIN ${CATEGORY_NAMES} k ON k."id" = kp."collectionId"` },
  brand: { label: 'products.brand', key: Prisma.sql`lower(NULLIF(btrim(p."brand"), ''))`, name: Prisma.sql`p."brand"` },
  supplier: { label: 'products.vendor', key: Prisma.sql`p."vendor"`, name: Prisma.sql`p."vendor"` },
  type: { label: 'products.type', key: Prisma.sql`lower(NULLIF(btrim(p."productType"), ''))`, name: Prisma.sql`p."productType"` },
  branch: { label: 'reports.by.branch', key: Prisma.sql`l.place`, name: Prisma.sql`b."name"` },
  seller: { label: 'reports.by.seller', key: Prisma.sql`l.seller`, name: Prisma.sql`s."name"` },
  // The list the customer is on now, chosen as when they buy (lib/price-lists.ts).
  list: { label: 'reports.by.list', key: Prisma.sql`w."id"`, name: Prisma.sql`w."name"`, join: Prisma.sql`LEFT JOIN LATERAL (SELECT y."id", y."name" FROM "PriceList" y WHERE y."active" AND (y."id" = c."priceListId" OR EXISTS (SELECT 1 FROM "CustomerTagMember" e WHERE e."customerId" = c."id" AND e."tagId" = y."customerTagId")) ORDER BY (y."id" = c."priceListId" IS TRUE) DESC, lower(y."name"), y."id" LIMIT 1) w ON true` },
  channel: { label: 'reports.by.channel', key: Prisma.sql`CASE WHEN l.src IN ('till', 'tillBack') THEN 'till' ELSE 'invoice' END`, name: Prisma.sql`NULL::text` },
} satisfies Record<string, Way>
export type By = keyof typeof WAYS
export const WAY_GROUPS: { label: MessageKey; ways: By[] }[] = [
  { label: 'reports.group.when', ways: ['day', 'week', 'month', 'quarter', 'year', 'document'] }, { label: 'reports.group.who', ways: ['customer', 'town', 'list', 'seller', 'branch', 'channel'] }, { label: 'reports.group.what', ways: ['product', 'size', 'category', 'brand', 'supplier', 'type'] }]
// What the rows can be kept to, by pressing one.
export const KEEP = ['customer', 'town', 'product', 'category', 'brand', 'supplier', 'type', 'branch', 'seller', 'list', 'channel'] as const satisfies readonly By[]
type Keep = typeof KEEP[number]
const DATES: readonly string[] = ['day', 'week', 'month', 'quarter', 'year']
const NONE = '-'

export type SalesFilter = Range & { by: By | 'field'; field: string; compare: '' | 'before' | 'year'; keep: Partial<Record<Keep, string>> }
type Query = Record<string, string | string[] | undefined>
export function readSalesFilter(query: Query, today: string): SalesFilter {
  const one = (k: string, max = 120) => (typeof query[k] === 'string' ? (query[k] as string).slice(0, max) : ''), by = one('by'), field = by.startsWith('field:') ? by.slice(6) : ''
  return { ...rangeOf({ from: one('from'), to: one('to') }, today), by: field ? 'field' : by in WAYS && Object.hasOwn(WAYS, by) ? by as By : 'day', field, compare: one('compare') === 'before' ? 'before' : one('compare') === 'year' ? 'year' : '', keep: Object.fromEntries(KEEP.flatMap(k => (one(k) ? [[k, one(k)]] : []))) }
}
const wayOf = (f: SalesFilter): Way => (f.by === 'field' ? { label: 'page.fields', key: Prisma.sql`NULLIF(btrim(mv."value"), '')`, name: Prisma.sql`mv."value"`, join: Prisma.sql`LEFT JOIN "MetafieldValue" mv ON mv."ownerId" = l."productId" AND mv."definitionId" = ${f.field}` } : WAYS[f.by])
export function salesLink(f: SalesFilter, change: Partial<SalesFilter> = {}, path = '/admin/reports/sales') {
  const n = { ...f, ...change }
  return `${path}?${new URLSearchParams([['from', n.from], ['to', n.to], ['by', n.by === 'field' ? `field:${n.field}` : n.by], ...(n.compare ? [['compare', n.compare]] : []), ...Object.entries(n.keep).filter((x): x is [string, string] => !!x[1])])}`
}

const JOINS = Prisma.sql`LEFT JOIN "Customer" c ON c."id" = l.customer LEFT JOIN "Product" p ON p."id" = l."productId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId" LEFT JOIN "StoreLocation" b ON b."id" = l.place LEFT JOIN "Salesperson" s ON s."id" = l.seller`
// The rows kept, each once: a join that could repeat a row goes in a question of its own.
const kept = (f: SalesFilter) => {
  const wants = KEEP.flatMap(k => { const want = f.keep[k], w: Way = WAYS[k]; return want ? [Prisma.sql`EXISTS (SELECT 1 FROM (SELECT 1) one ${w.join ?? Prisma.empty} WHERE COALESCE(${w.key}, ${NONE}) = ${want})`] : [] })
  return wants.length ? Prisma.sql`WHERE ${Prisma.join(wants, ' AND ')}` : Prisma.empty
}
type Figures = Sums & { sales: number; sold: number; back: number; net: number; vat: number; cost: number; unknown: number; before: number; beforeCost: number }
type Row = Figures & { key: string; name: string | null; src: string; doc: string; day: string; customer: string | null }
const FIGURES = Prisma.sql`count(DISTINCT l.ref) FILTER (WHERE l.now AND l.src IN ('till', 'invoice'))::int AS sales, ${SUMS(Prisma.sql`CASE WHEN l.now THEN l.n ELSE 0 END`, Prisma.sql`l."measure"`)}, COALESCE(sum(l.net) FILTER (WHERE l.now AND l.src IN ('till', 'invoice')), 0)::float8 AS sold, COALESCE(-sum(l.net) FILTER (WHERE l.now AND l.src IN ('tillBack', 'credit')), 0)::float8 AS back,
  COALESCE(sum(l.net) FILTER (WHERE l.now), 0)::float8 AS net, COALESCE(sum(l.vat) FILTER (WHERE l.now), 0)::float8 AS vat, COALESCE(sum(l.cost) FILTER (WHERE l.now), 0)::float8 AS cost, count(*) FILTER (WHERE l.now AND l."noCost")::int AS unknown, COALESCE(sum(l.net) FILTER (WHERE NOT l.now), 0)::float8 AS before, COALESCE(sum(l.cost) FILTER (WHERE NOT l.now), 0)::float8 AS "beforeCost"`

// Sold without a known cost: their profit looks like all of the price.
export const unpriced = (t: Say, n: number) => (n ? { warn: t('reports.note.noCost', { n }) } : {})
export type Context = { t: Say; user: PermissionSubject; zone: string; locale: Locale }
export async function salesFigures(f: SalesFilter, zone: string, part: Part) {
  const way = wayOf(f), dated = DATES.includes(f.by), compare = !!f.compare && !dated && f.by !== 'document', ranges: Range[] = [{ from: f.from, to: f.to }, ...(compare ? [rangeBefore(f, f.compare as 'before')] : [])]
  const rowsOf = Prisma.sql`WITH x AS (SELECT l.*, l.day BETWEEN ${f.from}::date AND ${f.to}::date AS now FROM ${LINES(ranges, zone)} l ${JOINS} ${kept(f)}), g AS (
    SELECT COALESCE(${way.key}, ${NONE}) AS key, max(${way.name}) AS name, min(l.src) AS src, min(l.doc) AS doc, to_char(min(l.day), 'YYYY-MM-DD') AS day, max(c."name") AS customer, ${FIGURES} FROM x l ${JOINS} ${way.join ?? Prisma.empty} GROUP BY 1)`
  const [totals] = await db.$queryRaw<(Figures & { rows: number })[]>`${rowsOf} SELECT ${FIGURES}, (SELECT count(*)::int FROM g) AS rows FROM x l`, at = pageOf(totals.rows, part)
  const order = dated ? Prisma.sql`key` : f.by === 'document' ? Prisma.sql`day DESC, name DESC, key` : Prisma.sql`net DESC, lower(name) NULLS LAST, key`
  return { totals, compare, dated, ...at, rows: await db.$queryRaw<Row[]>`${rowsOf} SELECT * FROM g ORDER BY ${order} LIMIT ${part.size} OFFSET ${(at.page - 1) * part.size}` }
}

const lastDay: Record<string, (d: string) => string> = { day: d => d, week: d => shiftDays(d, 6), month: endOfMonth, quarter: d => endOfMonth(shiftDays(d, 62)), year: d => `${d.slice(0, 4)}-12-31` }
export async function salesReport(f: SalesFilter, { t, user, zone, locale }: Context, part: Part): Promise<Report & { totals: Figures; profit: boolean }> {
  const { totals, rows, compare, dated, count, page, pages } = await salesFigures(f, zone, part).then(r => ({ ...r, count: r.totals.rows })), profit = hasPermission(user, 'stockValue.view'), way = wayOf(f), doc = f.by === 'document', most = Math.max(...rows.map(r => r.net), 1)
  const opens = { till: hasPermission(user, 'pos.sell') || hasPermission(user, 'receivables.view'), invoice: hasPermission(user, 'receivables.view') }
  // Pressing a row shows what is behind it: a month its days, a day its documents, a customer what they bought, an item who bought it.
  const behind = (r: Row): string | undefined => {
    if (doc) return r.src === 'invoice' ? opens.invoice ? `/admin/invoices/${r.doc}` : undefined : r.src === 'credit' ? opens.invoice ? `/admin/credit-notes/${r.doc}` : undefined : opens.till ? `/admin/till/sales/${r.doc}` : undefined
    if (dated) { const from = r.key < f.from ? f.from : r.key, end = lastDay[f.by](r.key); return salesLink(f, { from, to: end > f.to ? f.to : end, by: f.by === 'day' ? 'document' : f.by === 'year' || f.by === 'quarter' ? 'month' : 'day' }) }
    if (f.by === 'field' || f.by === 'size') return undefined
    return salesLink(f, { by: f.by === 'product' ? 'customer' : 'product', keep: { ...f.keep, [f.by]: r.key } })
  }
  const when = (d: string) => (f.by === 'month' ? formatMonth(d, locale) : f.by === 'quarter' ? t('reports.quarter', { n: Math.ceil(Number(d.slice(5, 7)) / 3), year: d.slice(0, 4) }) : f.by === 'year' ? d.slice(0, 4) : d)
  const name = (r: Row) => (f.by === 'channel' ? t(r.key === 'till' ? 'home.sales.till' : 'home.sales.invoices') : r.key === NONE ? t(f.by === 'customer' ? 'returns.passer' : 'reports.none') : r.name)
  const columns: Column[] = [{ label: t(way.label), kind: f.by === 'day' || f.by === 'week' ? 'day' : doc ? 'code' : 'text' }, ...(doc ? [{ label: t('common.date'), kind: 'day' as const }, { label: t('invoices.customer'), kind: 'text' as const }] : [{ label: t('reports.sales.count'), kind: 'count' as const }]), { label: t('stock.quantity'), kind: 'qty' }, { label: t('reports.sold'), kind: 'money' }, { label: t('reports.back'), kind: 'money' }, { label: t('reports.net'), kind: 'money' }, { label: t('reports.vat'), kind: 'money' },
    ...(profit ? [{ label: t('reports.cost'), kind: 'money' as const }, { label: t('reports.profit'), kind: 'money' as const }, { label: t('reports.margin'), kind: 'percent' as const }] : []), ...(compare ? [{ label: t('reports.before'), kind: 'money' as const }, { label: t('reports.change'), kind: 'percent' as const }, ...(profit ? [{ label: t('reports.profitChange'), kind: 'money' as const }] : [])] : [])]
  const cells = (r: Figures): Cell[] => [{ sums: r }, { v: r.sold }, { v: -r.back || 0 }, { v: r.net }, { v: r.vat }, ...(profit ? [{ v: r.cost }, { v: r.net - r.cost, bad: r.net - r.cost < 0 }, { v: marginOf(r.net, r.cost) }] : []), ...(compare ? [{ v: r.before }, { v: changeOf(r.net, r.before), bad: r.net < r.before }, ...(profit ? [{ v: r.net - r.cost - (r.before - r.beforeCost), bad: r.net - r.cost < r.before - r.beforeCost }] : [])] : [])]
  return { columns, count, page, pages, totals, profit,
    rows: rows.map(r => [{ v: dated ? when(r.key) : name(r), href: behind(r), ...(doc ? { sub: t(`reports.doc.${r.src as 'till'}`) } : { bar: Math.max(0, r.net) / most }) }, ...(doc ? [{ v: r.day }, { v: r.customer }] : [{ v: r.sales }]), ...cells(r)]),
    total: count ? [{ v: t('books.total') }, ...(doc ? [{}, {}] : [{ v: totals.sales }]), ...cells(totals)] : null,
    notes: [...(f.by === 'category' ? [t('reports.note.category')] : []), ...(f.by === 'list' ? [t('reports.note.list')] : [])], ...(profit ? unpriced(t, totals.unknown) : {}) }
}
// The names of what the rows are kept to, to show and take off again.
export async function keptNames(f: SalesFilter, t: Say): Promise<{ way: Keep; label: string; name: string }[]> {
  const nameOf: Record<Keep, (id: string) => Promise<string | undefined>> = {
    customer: async id => (await db.customer.findUnique({ where: { id }, select: { name: true } }))?.name, product: async id => (id.startsWith('words:') ? id.slice(6) : (await db.product.findUnique({ where: { id }, select: { name: true } }))?.name), category: async id => (await categories()).find(c => c.id === id)?.path,
    branch: async id => (await db.storeLocation.findUnique({ where: { id }, select: { name: true } }))?.name, seller: async id => (await db.salesperson.findUnique({ where: { id }, select: { name: true } }))?.name, list: async id => (await db.priceList.findUnique({ where: { id }, select: { name: true } }))?.name, channel: async id => t(id === 'till' ? 'home.sales.till' : 'home.sales.invoices'),
    town: async id => id, brand: async id => id, supplier: async id => id, type: async id => id }
  return Promise.all(KEEP.filter(k => f.keep[k]).map(async way => ({ way, label: t(WAYS[way].label), name: f.keep[way] === NONE ? t(way === 'customer' ? 'returns.passer' : 'reports.none') : await nameOf[way](f.keep[way]!) ?? t('reports.gone') })))
}
export const productFields = () => db.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
