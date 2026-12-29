import { Prisma } from '@prisma/client'
import { formatMonth } from '@/lib/i18n'
import { db } from '@/lib/prisma'
import { hasPermission } from '@/lib/permissions'
import { PAID } from '@/lib/receivables-server'
import { pageOf, type Cell, type Column, type Part, type Report } from '@/lib/report'
import type { Context } from '@/lib/reports/sales'

// Who owes, three ways: by the month it was charged, charge by charge, and the money received that names no invoice. What is paid is
// worked out as everywhere else (PAID in lib/receivables-server.ts).
export const OWED_VIEWS = ['month', 'invoice', 'loose'] as const
export type OwedFilter = { view: typeof OWED_VIEWS[number]; q: string; late: boolean }
export const readOwedFilter = (query: Record<string, unknown>): OwedFilter => ({ view: OWED_VIEWS.find(v => v === query.view) ?? 'month', q: String(query.q ?? '').trim().slice(0, 120), late: query.late === '1' })
const named = (q: string) => Prisma.sql`(${q} = '' OR strpos(lower(c."name"), lower(${q})) > 0 OR strpos(lower(c."code"), lower(${q})) > 0 OR strpos(COALESCE(c."phone", ''), ${q}) > 0)`
const OPEN = Prisma.sql`(SELECT p."id", p."userId", p."invoiceId", p."amount", p."onDay", p.paid, p."amount" - p.paid AS left_, COALESCE(i."dueOn"::date, p."onDay") AS due, i."number", e."orderId", e."reference" FROM ${PAID()} p JOIN "CustomerAccountEntry" e ON e."id" = p."id" LEFT JOIN "CustomerInvoice" i ON i."id" = p."invoiceId" WHERE p.paid < p."amount")`
// This month and the five before it, oldest first.
export function lastMonths(today: string, n = 6) { const [y, m] = today.split('-').map(Number); return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - n + i, 1)).toISOString().slice(0, 7)) }
const num = (rows: Record<string, unknown>) => Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]))

export async function owedReport(f: OwedFilter, today: string, { t, user, locale }: Context, part: Part): Promise<Report> {
  const who: Column = { label: t('invoices.customer'), kind: 'text' }, account = (id: string) => `/admin/receivables/${id}`
  if (f.view === 'month') {
    const months = lastMonths(today), first = `${months[0]}-01`
    const parts = Prisma.join(months.map((m, i) => Prisma.sql`COALESCE(sum(o.left_) FILTER (WHERE to_char(o."onDay", 'YYYY-MM') = ${m}), 0)::bigint AS ${Prisma.raw(`m${i}`)}`))
    const from = Prisma.sql`FROM "Customer" c JOIN (SELECT o."userId", sum(o.left_)::bigint AS owed, COALESCE(sum(o.left_) FILTER (WHERE o."onDay" < ${first}::date), 0)::bigint AS older, ${parts} FROM ${OPEN} o GROUP BY 1) o ON o."userId" = c."id" WHERE ${named(f.q)}`
    const sums = Prisma.join([Prisma.sql`COALESCE(sum(o.owed), 0)::bigint AS owed`, Prisma.sql`COALESCE(sum(o.older), 0)::bigint AS older`, ...months.map((_, i) => Prisma.sql`COALESCE(sum(o.${Prisma.raw(`m${i}`)}), 0)::bigint AS ${Prisma.raw(`m${i}`)}`)])
    const [all] = await db.$queryRaw<Record<string, unknown>[]>`SELECT count(*)::int AS n, ${sums} ${from}`, total = num(all) as Record<string, number>, { page, pages } = pageOf(total.n, part)
    const rows = (await db.$queryRaw<Record<string, unknown>[]>`SELECT c."id", c."name", o.* ${from} ORDER BY o.owed DESC, lower(c."name"), c."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`).map(num) as (Record<string, number> & { id: string; name: string })[]
    const line = (r: Record<string, number>): Cell[] => [{ v: r.owed }, { v: r.older, bad: r.older > 0 }, ...months.map((_, i) => ({ v: r[`m${i}`] }))]
    return { count: total.n, page, pages, notes: [t('reports.owed.month.note')], columns: [who, { label: t('receivables.total'), kind: 'money' }, { label: t('reports.owed.older'), kind: 'money' }, ...months.map((m): Column => ({ label: formatMonth(`${m}-01`, locale), kind: 'money' }))],
      rows: rows.map(r => [{ v: r.name, href: account(r.id) }, ...line(r)]), total: total.n ? [{ v: t('books.total') }, ...line(total)] : null }
  }
  if (f.view === 'invoice') {
    const from = Prisma.sql`FROM ${OPEN} o JOIN "Customer" c ON c."id" = o."userId" LEFT JOIN "Order" s ON s."id" = o."orderId" WHERE (${named(f.q)} OR COALESCE(o."number", s."orderNumber") = upper(${f.q})) AND (NOT ${f.late} OR o.due < ${today}::date)`
    const [all] = await db.$queryRaw<{ n: number; amount: number; paid: number; left: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(o."amount"), 0)::float8 AS amount, COALESCE(sum(o.paid), 0)::float8 AS paid, COALESCE(sum(o.left_), 0)::float8 AS left ${from}`, { page, pages } = pageOf(all.n, part)
    const rows = await db.$queryRaw<{ id: string; userId: string; name: string; number: string | null; invoiceId: string | null; orderId: string | null; on: string; due: string; late: number; amount: number; paid: number; left: number }[]>`SELECT o."id", o."userId", c."name", COALESCE(o."number", s."orderNumber", o."reference") AS number, o."invoiceId", s."id" AS "orderId", to_char(o."onDay", 'YYYY-MM-DD') AS on, to_char(o.due, 'YYYY-MM-DD') AS due, (${today}::date - o.due)::int AS late, o."amount"::float8 AS amount, o.paid::float8 AS paid, o.left_::float8 AS left ${from} ORDER BY o.due, o."onDay", o."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
    return { count: all.n, page, pages, notes: [], columns: [{ label: t('reports.by.document'), kind: 'code' }, who, { label: t('common.date'), kind: 'day' }, { label: t('reports.owed.due'), kind: 'day' }, { label: t('reports.owed.late'), kind: 'count' }, { label: t('purchases.total'), kind: 'money' }, { label: t('invoices.paid'), kind: 'money' }, { label: t('invoices.left'), kind: 'money' }],
      rows: rows.map(r => [{ v: r.number ?? t('reports.owed.other'), href: r.invoiceId ? `/admin/invoices/${r.invoiceId}` : r.orderId ? `/admin/till/sales/${r.orderId}` : account(r.userId) }, { v: r.name, href: account(r.userId) }, { v: r.on }, { v: r.due }, { v: r.late > 0 ? r.late : null, bad: true }, { v: r.amount }, { v: r.paid }, { v: r.left }]),
      total: all.n ? [{ v: t('books.total') }, {}, {}, {}, {}, { v: all.amount }, { v: all.paid }, { v: all.left }] : null }
  }
  const from = Prisma.sql`FROM "CustomerAccountEntry" e JOIN "Customer" c ON c."id" = e."userId" LEFT JOIN (SELECT "userId", -sum("amount") AS n FROM "CustomerAccountEntry" WHERE "voidedAt" IS NULL GROUP BY 1) a ON a."userId" = c."id" WHERE e."type" = 'PAYMENT' AND e."amount" < 0 AND e."invoiceId" IS NULL AND e."voidedAt" IS NULL AND ${named(f.q)}`
  const [all] = await db.$queryRaw<{ n: number; amount: number }[]>`SELECT count(*)::int AS n, COALESCE(-sum(e."amount"), 0)::float8 AS amount ${from}`, { page, pages } = pageOf(all.n, part)
  const rows = await db.$queryRaw<{ id: string; userId: string; name: string; number: string | null; on: string; method: string | null; reference: string | null; amount: number; ahead: number }[]>`SELECT e."id", e."userId", c."name", e."number", to_char(e."onDay", 'YYYY-MM-DD') AS on, e."method", e."reference", (-e."amount")::float8 AS amount, GREATEST(0, a.n)::float8 AS ahead ${from} ORDER BY e."onDay" DESC, e."createdAt" DESC, e."id" LIMIT ${part.size} OFFSET ${(page - 1) * part.size}`
  return { count: all.n, page, pages, notes: [t('reports.owed.loose.note')], columns: [{ label: t('reports.owed.receipt'), kind: 'code' }, who, { label: t('common.date'), kind: 'day' }, { label: t('reports.owed.reference'), kind: 'text', wide: 18 }, { label: t('reports.owed.amount'), kind: 'money' }, { label: t('reports.owed.ahead'), kind: 'money' }],
    rows: rows.map(r => [{ v: r.number, href: hasPermission(user, 'receivables.view') && r.number ? `/admin/receipts/${r.id}` : undefined }, { v: r.name, href: account(r.userId) }, { v: r.on }, { v: r.reference }, { v: r.amount }, { v: r.ahead }]), total: all.n ? [{ v: t('books.total') }, {}, {}, {}, { v: all.amount }, {}] : null }
}
