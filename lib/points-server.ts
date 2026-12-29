import { Prisma } from '@prisma/client'
import { hasFeature } from '@/lib/company/features'
import { MAX_CENTS } from '@/lib/money'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'
import { holdCustomer } from '@/lib/receivables-server'
import { userError } from '@/lib/user-error'

// Loyalty points. One point is always worth one cent, so what customers hold is an amount of money the company owes, and the books say
// it. What a customer has is counted from what they earned and spent, never stored; the database refuses going below nothing.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
export const pointsOf = async (tx: Pick<Tx, '$queryRaw'>, customerId: string) => Number((await tx.$queryRaw<{ n: bigint }[]>`SELECT points_left(${customerId}) AS n`)[0].n)
// What a sale earns: on what was paid, but not on the part paid with points.
export const earns = (paid: number, perDollar: number) => Math.floor(paid * perDollar / 100)

export async function savePointRules(raw: Record<string, unknown>) {
  const { perDollar, least } = raw
  if (!Number.isInteger(perDollar) || (perDollar as number) < 1 || (perDollar as number) > 50) throw userError('points.err.rate')
  if (!Number.isInteger(least) || (least as number) < 1 || (least as number) > MAX_CENTS) throw userError('points.err.least')
  const data = { tillPoints: raw.on === true, pointsPerDollar: perDollar as number, pointsLeast: least as number }
  await db.companyProfile.update({ where: { id: 1 }, data })
  return data
}
// By hand: a thank you, a prize, or a mistake put right. `points`: less than zero takes them away.
export async function changePoints(actorId: string, input: Record<string, unknown>) {
  const clientRef = text(input.clientRef, 80), reason = text(input.reason, 300), points = input.points as number
  if (!/^[\w-]{8,80}$/.test(clientRef)) throw userError('error.invalid')
  if (!Number.isInteger(points) || !points || Math.abs(points) > MAX_CENTS) throw userError('points.err.count')
  if (reason.length < 3) throw userError('receive.err.reason')
  return db.$transaction(async tx => {
    const customer = await holdCustomer(tx, input.customerId), same = await tx.pointEntry.findUnique({ where: { clientRef } })
    if (same) return { entry: same, customer, again: true }
    if (!(await tx.companyProfile.findUniqueOrThrow({ where: { id: 1 }, select: { tillPoints: true } })).tillPoints || !await hasFeature('points')) throw userError('points.err.off', 409)
    if (points < 0 && await pointsOf(tx, customer.id) < -points) throw userError('points.err.few', 409, undefined, { left: await pointsOf(tx, customer.id) })
    return { again: false, customer, entry: await tx.pointEntry.create({ data: { customerId: customer.id, type: points > 0 ? 'GIVEN' : 'TAKEN', points, reason, actorId, clientRef } }) }
  }, TIMES)
}

export type PointRow = { id: string; name: string; code: string; left: number; earned: number; used: number }
export async function pointList(input: { q: string; page: number; size: number }) {
  const q = input.q.trim(), rows = Prisma.sql`FROM (SELECT c."id", c."name", c."code", points_left(c."id")::float8 AS left, COALESCE((SELECT sum(e."points") FROM "PointEntry" e WHERE e."customerId" = c."id"), 0)::float8 AS earned, COALESCE((SELECT sum(p."amount") FROM "TillPayment" p WHERE p."pointsOfId" = c."id"), 0)::float8 AS used
    FROM "Customer" c WHERE EXISTS (SELECT 1 FROM "PointEntry" e WHERE e."customerId" = c."id") AND (${q} = '' OR strpos(lower(c."name"), lower(${q})) > 0 OR lower(c."code") = lower(${q}))) r`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${rows}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const [{ owed }] = await db.$queryRaw<{ owed: number }[]>`SELECT (COALESCE((SELECT sum("points") FROM "PointEntry"), 0) - COALESCE((SELECT sum("amount") FROM "TillPayment" WHERE "method" = 'POINTS'), 0))::float8 AS owed`
  return { page, pages, owed, rows: await db.$queryRaw<PointRow[]>`SELECT r.* ${rows} ORDER BY r.left DESC, lower(r."name"), r."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}` }
}
export type PointMove = { id: string; at: Date; type: 'EARNED' | 'BACK' | 'GIVEN' | 'TAKEN' | 'USED' | 'RETURNED'; points: number; reason: string | null; saleId: string | null; number: string | null }
// The last ones, newest first, for a customer's page.
export const pointMoves = (customerId: string, most = 20) => db.$queryRaw<PointMove[]>`SELECT m.*, o."orderNumber" AS number FROM (
    SELECT e."id", e."createdAt" AS at, e."type", e."points", e."reason", COALESCE(e."orderId", r."orderId") AS "saleId" FROM "PointEntry" e LEFT JOIN "ReturnRequest" r ON r."id" = e."returnId" WHERE e."customerId" = ${customerId}
    UNION ALL SELECT p."id", p."createdAt", CASE WHEN p."amount" > 0 THEN 'USED' ELSE 'RETURNED' END, -p."amount", NULL, COALESCE(p."orderId", r."orderId") FROM "TillPayment" p LEFT JOIN "ReturnRequest" r ON r."id" = p."returnId" WHERE p."pointsOfId" = ${customerId}) m
  LEFT JOIN "Order" o ON o."id" = m."saleId" ORDER BY m.at DESC, m."id" LIMIT ${most}`
