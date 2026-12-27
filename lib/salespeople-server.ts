import { Prisma } from '@prisma/client'
import { day, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { isUniqueConflict } from '@/lib/error-classify'
import { ITS_PEOPLE } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Salespeople, and what each of them sold. Who made a sale is kept beside it (SalesCredit), with their commission at that moment, so it
// can be put right later without touching the sale, and a new percentage changes nothing already sold.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
export async function saveSalesperson(id: string | null, raw: Record<string, unknown>) {
  const name = text(raw.name, 80), percent = Number(raw.commission ?? 0), commissionBps = Math.round(percent * 100), userId = text(raw.userId, 64) || null
  if (name.length < 2) throw userError('people.err.name')
  if (!(commissionBps >= 0 && commissionBps <= 10_000)) throw userError('people.err.commission')
  if (userId && !await db.user.count({ where: { ...ITS_PEOPLE, id: userId } })) throw userError('error.invalid')
  const data = { name, phone: text(raw.phone, 40) || null, userId, commissionBps, active: raw.active !== false }
  if (userId && await db.salesperson.count({ where: { userId, ...(id ? { NOT: { id } } : {}) } })) throw userError('people.err.user', 409)
  if (id && !await db.salesperson.count({ where: { id } })) throw userError('people.err.gone', 404)
  try { return id ? await db.salesperson.update({ where: { id }, data }) : await db.salesperson.create({ data }) } catch (e) { if (isUniqueConflict(e)) throw userError('people.err.taken', 409, undefined, { name }); throw e }
}
// To choose from. `userId`: whose sign-in it is, so the till starts with the cashier's own name.
export type Seller = { id: string; name: string; userId: string | null }
export const sellers = (): Promise<Seller[]> => db.salesperson.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, userId: true } })

// The salesperson someone chose, or nobody. One who is off can stay where they already are (`was`), but is not chosen anew.
export async function sellerOf(tx: Pick<Tx, 'salesperson'>, raw: unknown, was: string | null = null, late = false) {
  if (!raw) return null
  const found = await tx.salesperson.findUnique({ where: { id: String(raw) } })
  if (!found) throw userError('people.err.gone', 404)
  if (!found.active && found.id !== was && !late) throw userError('people.err.off', 409, undefined, { name: found.name })
  return found
}
export type Of = { orderId: string } | { invoiceId: string }
export const creditSale = (tx: Pick<Tx, 'salesCredit'>, who: { id: string; commissionBps: number } | null, of: Of) => (who ? tx.salesCredit.create({ data: { ...of, salespersonId: who.id, commissionBps: who.commissionBps } }) : null)
export const creditOf = (of: Of) => db.salesCredit.findUnique({ where: of as { orderId: string }, select: { salesperson: { select: { id: true, name: true } } } })
// A sale or an invoice that was someone else's, or nobody's.
export async function setCredit(raw: Record<string, unknown>) {
  const of: Of = raw.orderId ? { orderId: String(raw.orderId) } : { invoiceId: String(raw.invoiceId ?? '') }
  return db.$transaction(async tx => {
    // Held, so two people changing it are taken one after the other.
    const [doc] = 'orderId' in of ? await tx.$queryRaw<{ number: string }[]>`SELECT "orderNumber" AS number FROM "Order" WHERE "id" = ${of.orderId} AND "channel" = 'pos' FOR UPDATE` : await tx.$queryRaw<{ number: string }[]>`SELECT "number" FROM "CustomerInvoice" WHERE "id" = ${of.invoiceId} FOR UPDATE`
    if (!doc) throw userError('orderId' in of ? 'till.err.noSale' : 'invoices.err.gone', 404)
    const before = await tx.salesCredit.findUnique({ where: of as { orderId: string }, include: { salesperson: true } }), now = await sellerOf(tx, raw.salespersonId, before?.salespersonId)
    if (before?.salespersonId !== now?.id) { if (before) await tx.salesCredit.delete({ where: { id: before.id } }); await creditSale(tx, now, of) }
    return { of, number: doc.number, before: before?.salesperson.name ?? null, now: now?.name ?? null, changed: before?.salespersonId !== now?.id }
  }, TIMES)
}
// From one salesperson to another: their customers, their orders and quotes still open, and, from a day on, what they already sold, at
// the new person's commission.
export async function handOver(raw: Record<string, unknown>) {
  const from = String(raw.from ?? ''), to = String(raw.to ?? ''), since = raw.since ? readDay(raw.since) : null, { timeZone } = await getCompanyProfile()
  if (!from || !to || from === to) throw userError('people.err.two')
  if (raw.since && !since) throw userError('error.invalid')
  return db.$transaction(async tx => {
    const held = await tx.$queryRaw<{ id: string; name: string; active: boolean; bps: number }[]>`SELECT "id", "name", "active", "commissionBps" AS bps FROM "Salesperson" WHERE "id" IN (${from}, ${to}) ORDER BY "id" FOR UPDATE`, a = held.find(p => p.id === from), b = held.find(p => p.id === to)
    if (!a || !b) throw userError('people.err.gone', 404)
    if (!b.active) throw userError('people.err.off', 409, undefined, { name: b.name })
    const now = new Date(), customers = await tx.$executeRaw`UPDATE "Customer" SET "salespersonId" = ${to}, "updatedAt" = ${now} WHERE "salespersonId" = ${from}`
    const orders = await tx.$executeRaw`UPDATE "SalesOrder" SET "salespersonId" = ${to}, "version" = "version" + 1, "updatedAt" = ${now} WHERE "salespersonId" = ${from} AND "status" IN ('DRAFT', 'OPEN')`
    const sales = since ? await tx.$executeRaw`UPDATE "SalesCredit" x SET "salespersonId" = ${to}, "commissionBps" = ${b.bps}, "updatedAt" = ${now} WHERE x."salespersonId" = ${from} AND (EXISTS (SELECT 1 FROM "Order" o WHERE o."id" = x."orderId" AND ((o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})::date >= ${day(since)}::date) OR EXISTS (SELECT 1 FROM "CustomerInvoice" i WHERE i."id" = x."invoiceId" AND i."issuedOn"::date >= ${day(since)}::date))` : 0
    return { from: a.name, to: b.name, customers, orders, sales }
  }, TIMES)
}

// ---- What they sold ----
// Without VAT, from one day to another. What came back counts on the day it came back, and takes its commission with it. A voided invoice
// counts for nothing.
export type Moved = { at: string; kind: 'sale' | 'return' | 'invoice' | 'credit'; id: string; number: string; customer: string | null; who: string; net: number; bps: number }
const MOVED = (from: string, to: string, zone: string) => {
  const here = (c: Prisma.Sql) => Prisma.sql`((${c} AT TIME ZONE 'UTC') AT TIME ZONE ${zone})::date`, within = (d: Prisma.Sql) => Prisma.sql`${d} BETWEEN ${from}::date AND ${to}::date`
  return Prisma.sql`(SELECT 'sale' AS kind, o."id", o."orderNumber" AS number, ${here(Prisma.sql`o."createdAt"`)} AS at, o."userId" AS customer, x."salespersonId" AS who, (o."grandTotal" - o."taxTotal")::bigint AS net, x."commissionBps" AS bps FROM "SalesCredit" x JOIN "Order" o ON o."id" = x."orderId" WHERE ${within(here(Prisma.sql`o."createdAt"`))}
    UNION ALL SELECT 'return', o."id", r."number", ${here(Prisma.sql`r."createdAt"`)}, o."userId", x."salespersonId", -(r."refundAmount" - r."vatAmount")::bigint, x."commissionBps" FROM "SalesCredit" x JOIN "Order" o ON o."id" = x."orderId" JOIN "ReturnRequest" r ON r."orderId" = o."id" AND r."posShiftId" IS NOT NULL WHERE ${within(here(Prisma.sql`r."createdAt"`))}
    UNION ALL SELECT 'invoice', i."id", i."number", i."issuedOn"::date, i."userId", x."salespersonId", (i."total" - i."vatAmount")::bigint, x."commissionBps" FROM "SalesCredit" x JOIN "CustomerInvoice" i ON i."id" = x."invoiceId" WHERE i."voidedAt" IS NULL AND ${within(Prisma.sql`i."issuedOn"::date`)}
    UNION ALL SELECT 'credit', c."id", c."number", c."issuedOn"::date, i."userId", x."salespersonId", -(c."total" - c."vatAmount")::bigint, x."commissionBps" FROM "SalesCredit" x JOIN "CustomerInvoice" i ON i."id" = x."invoiceId" JOIN "CreditNote" c ON c."invoiceId" = i."id" WHERE i."voidedAt" IS NULL AND ${within(Prisma.sql`c."issuedOn"::date`)}) m`
}
export type SellerRow = { id: string; name: string; phone: string | null; userId: string | null; commissionBps: number; active: boolean; customers: number; sales: number; sold: number; back: number; commission: number }
export async function sellerList(from: string, to: string): Promise<SellerRow[]> {
  const { timeZone } = await getCompanyProfile()
  return db.$queryRaw<SellerRow[]>`SELECT p."id", p."name", p."phone", p."userId", p."commissionBps", p."active", (SELECT count(*)::int FROM "Customer" c WHERE c."salespersonId" = p."id") AS customers, COALESCE(s.sales, 0)::int AS sales, COALESCE(s.sold, 0)::float8 AS sold, COALESCE(s.back, 0)::float8 AS back, COALESCE(round(s.owed / 10000.0), 0)::float8 AS commission
    FROM "Salesperson" p LEFT JOIN (SELECT m.who, count(*) FILTER (WHERE m.net >= 0) AS sales, sum(m.net) FILTER (WHERE m.net > 0) AS sold, -sum(m.net) FILTER (WHERE m.net < 0) AS back, sum(m.net * m.bps) AS owed FROM ${MOVED(from, to, timeZone)} GROUP BY 1) s ON s.who = p."id" ORDER BY p."active" DESC, COALESCE(s.sold, 0) - COALESCE(s.back, 0) DESC, lower(p."name")`
}
export async function sellerPage(id: string, from: string, to: string, page = 1, size = 50) {
  const { timeZone } = await getCompanyProfile(), row = (await sellerList(from, to)).find(p => p.id === id)
  if (!row) return null
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM ${MOVED(from, to, timeZone)} WHERE m.who = ${id}`, pages = Math.max(1, Math.ceil(n / size)), at = Math.min(pages, Math.max(1, page))
  return { row, page: at, pages, moves: await db.$queryRaw<Moved[]>`SELECT m.kind, m."id", m.number, to_char(m.at, 'YYYY-MM-DD') AS at, c."name" AS customer, m.who, m.net::float8 AS net, m.bps FROM ${MOVED(from, to, timeZone)} LEFT JOIN "Customer" c ON c."id" = m.customer WHERE m.who = ${id} ORDER BY m.at DESC, m.number DESC LIMIT ${size} OFFSET ${(at - 1) * size}` }
}
