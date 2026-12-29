import { Prisma } from '@prisma/client'
import { rangeOf, type Range } from '@/lib/date-range'
import { db } from '@/lib/prisma'
import { hasPermission } from '@/lib/permissions'
import { pageOf, type Cell, type Column, type Part, type Report } from '@/lib/report'
import { LINES } from '@/lib/reports/lines'
import { salesLink, unpriced, type Context } from '@/lib/reports/sales'

// Every customer on one line: who they are, what they bought in these days, what they paid, and what they owe now.
export type PeopleFilter = Range & { q: string; show: '' | 'bought' | 'quiet' | 'owes' }
export const readPeopleFilter = (query: Record<string, unknown>, today: string): PeopleFilter => ({ ...rangeOf(query as { from?: string; to?: string }, today), q: String(query.q ?? '').trim().slice(0, 120), show: (['bought', 'quiet', 'owes'] as const).find(s => s === query.show) ?? '' })
type Row = { id: string; name: string; code: string; phone: string | null; email: string | null; town: string | null; seller: string | null; active: boolean; sales: number; net: number; cost: number; paid: number; owes: number; limit: number; days: number; last: string | null }
export async function peopleReport(f: PeopleFilter, { t, user, zone }: Context, part: Part): Promise<Report> {
  const money = hasPermission(user, 'receivables.view'), profit = hasPermission(user, 'stockValue.view'), opens = hasPermission(user, 'customers.view')
  const with_ = Prisma.sql`WITH l AS (SELECT * FROM ${LINES([f], zone)} z WHERE z.customer IS NOT NULL), s AS (SELECT l.customer, count(DISTINCT l.ref) FILTER (WHERE l.src IN ('till', 'invoice'))::int AS sales, sum(l.net) AS net, sum(l.cost) AS cost, count(*) FILTER (WHERE l."noCost") AS unknown FROM l GROUP BY 1),
    e AS (SELECT "userId", sum("amount") AS owes, -sum("amount") FILTER (WHERE "type" IN ('PAYMENT', 'PAYOUT') AND "onDay" BETWEEN ${f.from}::date AND ${f.to}::date) AS paid FROM "CustomerAccountEntry" WHERE "voidedAt" IS NULL GROUP BY 1),
    r AS (SELECT c."id", c."name", c."code", c."phone", c."email", c."active", (SELECT z."city" FROM "Address" z WHERE z."customerId" = c."id" ORDER BY z."isDefault" DESC, z."createdAt", z."id" LIMIT 1) AS town, p."name" AS seller, COALESCE(s.sales, 0) AS sales, COALESCE(s.net, 0)::float8 AS net, COALESCE(s.cost, 0)::float8 AS cost, COALESCE(s.unknown, 0) AS unknown, COALESCE(e.paid, 0)::float8 AS paid, COALESCE(e.owes, 0)::float8 AS owes,
      COALESCE(a."creditLimit", 0)::float8 AS limit, COALESCE(a."termsDays", 0) AS days, to_char(GREATEST((SELECT max(((o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${zone})::date) FROM "Order" o WHERE o."userId" = c."id" AND o."channel" = 'pos'), (SELECT max(i."issuedOn")::date FROM "CustomerInvoice" i WHERE i."userId" = c."id" AND i."voidedAt" IS NULL AND i."kind" = 'INVOICE')), 'YYYY-MM-DD') AS last
      FROM "Customer" c LEFT JOIN s ON s.customer = c."id" LEFT JOIN e ON e."userId" = c."id" LEFT JOIN "CustomerAccount" a ON a."userId" = c."id" LEFT JOIN "Salesperson" p ON p."id" = c."salespersonId"
      WHERE (${f.q} = '' OR strpos(lower(c."name"), lower(${f.q})) > 0 OR strpos(lower(c."code"), lower(${f.q})) > 0 OR strpos(COALESCE(c."phone", ''), ${f.q}) > 0))`
  const only = f.show === 'bought' ? Prisma.sql`WHERE r.sales > 0` : f.show === 'quiet' ? Prisma.sql`WHERE r.sales = 0` : f.show === 'owes' && money ? Prisma.sql`WHERE r.owes > 0` : Prisma.empty
  const [all] = await db.$queryRaw<{ n: number; sales: number; net: number; cost: number; paid: number; owes: number; unknown: number }[]>`${with_} SELECT count(*)::int AS n, COALESCE(sum(r.unknown), 0)::int AS unknown, COALESCE(sum(r.sales), 0)::int AS sales, COALESCE(sum(r.net), 0)::float8 AS net, COALESCE(sum(r.cost), 0)::float8 AS cost, COALESCE(sum(r.paid), 0)::float8 AS paid, COALESCE(sum(r.owes), 0)::float8 AS owes FROM r ${only}`, { page, pages } = pageOf(all.n, part)
  const rows = await db.$queryRaw<Row[]>`${with_} SELECT * FROM r ${only} ORDER BY r.net DESC, r.owes DESC, lower(r."name"), r."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
  const text = (label: string, wide = 18): Column => ({ label, kind: 'text', wide }), cash = (label: string): Column => ({ label, kind: 'money' }), days = salesLink({ ...f, by: 'product', field: '', compare: '', keep: {} })
  return { count: all.n, page, pages, notes: [], ...(profit ? unpriced(t, all.unknown) : {}),
    columns: [text(t('invoices.customer'), 30), { label: t('reports.people.code'), kind: 'code' }, { label: t('reports.people.phone'), kind: 'code' }, text(t('customers.city')), text(t('reports.by.seller')), { label: t('reports.sales.count'), kind: 'count' }, cash(t('reports.net')), ...(profit ? [cash(t('reports.profit'))] : []), ...(money ? [cash(t('reports.people.paid')), cash(t('reports.people.owes')), cash(t('reports.people.limit')), { label: t('reports.people.terms'), kind: 'count' as const }] : []), { label: t('reports.last'), kind: 'day' }],
    rows: rows.map(r => [{ v: r.name, href: opens ? `/admin/customers/${r.id}` : undefined, ...(r.active ? {} : { sub: t('reports.people.off') }) }, { v: r.code }, { v: r.phone }, { v: r.town }, { v: r.seller }, { v: r.sales }, { v: r.net, href: r.sales ? `${days}&customer=${encodeURIComponent(r.id)}` : undefined }, ...(profit ? [{ v: r.net - r.cost, bad: r.net < r.cost }] : []), ...(money ? [{ v: r.paid }, { v: r.owes, bad: r.limit > 0 && r.owes > r.limit, href: `/admin/receivables/${r.id}` }, { v: r.limit || null }, { v: r.days || null }] : []), { v: r.last }] as Cell[]),
    total: all.n ? [{ v: t('books.total') }, {}, {}, {}, {}, { v: all.sales }, { v: all.net }, ...(profit ? [{ v: all.net - all.cost }] : []), ...(money ? [{ v: all.paid }, { v: all.owes }, {}, {}] : []), {}] : null }
}
