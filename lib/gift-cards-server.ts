import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { companyToday, day, readDay } from '@/lib/batches'
import { MIN_CARD, cleanCard } from '@/lib/codes'
import { MAX_CENTS } from '@/lib/money'
import { hasFeature } from '@/lib/company/features'
import { db } from '@/lib/prisma'
import { MAX_LBP } from '@/lib/receivables'
import { TIMES, type Tx } from '@/lib/stock'
import { poundsIn } from '@/lib/till'
import { userError } from '@/lib/user-error'

// Gift cards. Selling one is no sale: the money is owed to whoever holds the card until they buy with it, and VAT is on what they
// buy. The code is kept as a fingerprint only, so nobody can read it from a copy of the database or a list. What is left is always
// counted, and the database refuses taking more. See docs/decisions/026-till-codes-offline.md.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const refOf = (raw: unknown) => { const r = text(raw, 80); if (!/^[\w-]{8,80}$/.test(r)) throw userError('error.invalid'); return r }
const readCode = (raw: unknown) => { const code = cleanCard(raw); if (code.length < MIN_CARD) throw userError('gifts.err.code', 400, undefined, { min: MIN_CARD }); return code }
const print = (code: string) => createHash('sha256').update(`gift-card:${code}`).digest('hex')
const left = async (tx: Pick<Tx, '$queryRaw'>, id: string) => Number((await tx.$queryRaw<{ n: bigint }[]>`SELECT gift_card_left(${id}) AS n`)[0].n)
async function mustBeOn(tx: Pick<Tx, 'companyProfile'>) { if (!(await tx.companyProfile.findUniqueOrThrow({ where: { id: 1 }, select: { tillGiftCards: true } })).tillGiftCards || !await hasFeature('giftCards')) throw userError('gifts.err.offNow', 409) }

// The card with this code, and what is left on it. In a sale, `tx` holds it until the sale is saved.
export async function giftCardFor(raw: unknown, today: string, tx?: Tx) {
  const own = tx ?? db, code = cleanCard(raw)
  await mustBeOn(own)
  const card = code ? await own.giftCard.findUnique({ where: { codeHash: print(code) } }) : null
  if (tx && card) await tx.$queryRaw`SELECT 1 AS ok FROM "GiftCard" WHERE "id" = ${card.id} FOR UPDATE`
  if (!card) throw userError('gifts.err.unknown', 404)
  const now = tx ? await tx.giftCard.findUniqueOrThrow({ where: { id: card.id } }) : card
  if (now.closedAt) throw userError('gifts.err.closed', 409)
  if (now.endsOn && day(now.endsOn) < today) throw userError('gifts.err.over', 409, undefined, { day: day(now.endsOn) })
  return { id: card.id, last4: card.last4, left: await left(own, card.id) }
}

type New = { code: string; amount: number; customerId: string | null; endsOn: Date | null; note: string | null }
async function readNew(input: Record<string, unknown>): Promise<New> {
  const code = readCode(input.code), endsOn = input.endsOn ? readDay(input.endsOn) : null, amount = input.amount
  if (!Number.isInteger(amount) || (amount as number) < 1 || (amount as number) > MAX_CENTS) throw userError('bills.err.amount')
  if (input.endsOn && (!endsOn || day(endsOn) < await companyToday())) throw userError('gifts.err.day')
  return { code, amount: amount as number, customerId: input.customerId ? String(input.customerId) : null, endsOn, note: text(input.note, 300) || null }
}
async function make(tx: Tx, n: New) {
  await mustBeOn(tx)
  if (n.customerId && !await tx.customer.findUnique({ where: { id: n.customerId } })) throw userError('customers.err.gone', 404)
  const codeHash = print(n.code)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${codeHash}))`
  if (await tx.giftCard.findUnique({ where: { codeHash } })) throw userError('gifts.err.taken', 409)
  return tx.giftCard.create({ data: { codeHash, last4: n.code.slice(-4), customerId: n.customerId, endsOn: n.endsOn, note: n.note } })
}
// Sold at a till: the money goes into this drawer. `shift`: holds the cashier's open till; `rateNow`: the day's rate.
export async function sellCard(actorId: string, input: Record<string, unknown>, shift: (tx: Tx) => Promise<{ id: string }>, rateNow: (tx: Tx) => Promise<number | null>) {
  const clientRef = refOf(input.clientRef), method = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER'].find(m => m === input.method), pounds = method === 'CASH_LBP', lbp = input.lbp as number, n = await readNew(input)
  if (!method) throw userError('bills.err.method')
  if (pounds && (!Number.isInteger(lbp) || lbp < 1 || lbp > MAX_LBP)) throw userError('bills.err.amount')
  return db.$transaction(async tx => {
    const { id: shiftId } = await shift(tx), same = await tx.giftCardEntry.findUnique({ where: { clientRef }, include: { card: true } })
    if (same) return { card: same.card, again: true }
    const rate = pounds ? await rateNow(tx) : null
    if (pounds && !rate) throw userError('till.err.noRate', 409)
    if (pounds && rate !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
    // In pounds the card is worth what the pounds are.
    if (pounds && poundsIn(lbp, rate!) !== n.amount) throw userError('invoices.err.changed', 409, 'CHANGED')
    const card = await make(tx, n)
    await tx.giftCardEntry.create({ data: { cardId: card.id, type: 'SOLD', amount: n.amount, shiftId, method, lbp: pounds ? lbp : null, rate, actorId, clientRef } })
    return { card, again: false }
  }, TIMES)
}
// Given for nothing: thanks, a prize, making something good.
export async function giveCard(actorId: string, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), reason = text(input.reason, 300), n = await readNew(input)
  if (reason.length < 3) throw userError('receive.err.reason')
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${clientRef}))`
    const same = await tx.giftCardEntry.findUnique({ where: { clientRef }, include: { card: true } })
    if (same) return { card: same.card, again: true }
    const card = await make(tx, n)
    await tx.giftCardEntry.create({ data: { cardId: card.id, type: 'GIVEN', amount: n.amount, reason, actorId, clientRef } })
    return { card, again: false }
  }, TIMES)
}
// Closed for good: lost, or never coming back. What was left is no longer owed to anyone.
export async function closeCard(actorId: string, id: string, input: Record<string, unknown>) {
  const reason = text(input.reason, 300)
  if (reason.length < 3) throw userError('receive.err.reason')
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS ok FROM "GiftCard" WHERE "id" = ${id} FOR UPDATE`
    const card = await tx.giftCard.findUnique({ where: { id } })
    if (!card) throw userError('gifts.err.unknown', 404)
    if (card.closedAt) throw userError('gifts.err.closed', 409)
    const rest = await left(tx, id)
    if (rest !== input.left) throw userError('gifts.err.moved', 409, 'CHANGED')
    await tx.giftCardEntry.create({ data: { cardId: id, type: 'CLOSED', amount: -rest || 0, reason, actorId } })
    return { card: await tx.giftCard.update({ where: { id }, data: { closedAt: new Date() } }), left: rest }
  }, TIMES)
}

export type CardState = 'open' | 'empty' | 'over' | 'closed'
export type CardRow = { id: string; last4: string; customer: string | null; note: string | null; endsOn: Date | null; createdAt: Date; put: number; left: number; state: CardState }
export async function cardList(input: { q: string; state: string; page: number; size: number }) {
  const q = input.q.trim(), code = cleanCard(q), today = await companyToday()
  // A whole code finds its card; otherwise the last four signs, or a customer's name.
  const rows = Prisma.sql`FROM (SELECT g."id", g."last4", c."name" AS customer, g."note", g."endsOn", g."createdAt", x.put, x.rest AS left, CASE WHEN g."closedAt" IS NOT NULL THEN 'closed' WHEN x.rest = 0 THEN 'empty' WHEN g."endsOn" < ${today}::date THEN 'over' ELSE 'open' END AS state
      FROM "GiftCard" g LEFT JOIN "Customer" c ON c."id" = g."customerId" CROSS JOIN LATERAL (SELECT COALESCE((SELECT sum(e."amount") FROM "GiftCardEntry" e WHERE e."cardId" = g."id" AND e."type" <> 'CLOSED'), 0)::float8 AS put, gift_card_left(g."id")::float8 AS rest) x
      WHERE ${q} = '' OR g."codeHash" = ${code.length >= MIN_CARD ? print(code) : ''} OR g."last4" = ${code} OR strpos(lower(COALESCE(c."name", '')), lower(${q})) > 0) r`
  const counts = await db.$queryRaw<{ state: CardState; n: number; left: number }[]>`SELECT state, count(*)::int AS n, sum(r.left)::float8 AS left ${rows} GROUP BY 1`, total = counts.filter(c => !input.state || c.state === input.state).reduce((n, c) => n + c.n, 0), pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  return { counts, page, pages, rows: await db.$queryRaw<CardRow[]>`SELECT r.* ${rows} WHERE ${input.state} = '' OR state = ${input.state} ORDER BY r."createdAt" DESC, r."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}` }
}
export async function cardPage(id: string) {
  const card = await db.giftCard.findUnique({ where: { id }, include: { customer: { select: { id: true, name: true } }, entries: { orderBy: { createdAt: 'asc' }, include: { shift: { select: { number: true } } } }, payments: { orderBy: { createdAt: 'asc' }, include: { order: { select: { id: true, orderNumber: true } }, return: { select: { number: true, orderId: true } } } } } })
  if (!card) return null
  const rest = await left(db, id), state: CardState = card.closedAt ? 'closed' : !rest ? 'empty' : card.endsOn && day(card.endsOn) < await companyToday() ? 'over' : 'open'
  const moves = [...card.entries.map(e => ({ at: e.createdAt, type: e.type as 'SOLD' | 'GIVEN' | 'CLOSED' | 'USED' | 'BACK', amount: e.amount, note: e.reason, number: e.shift?.number ?? null, href: e.shiftId ? `/admin/till/shifts/${e.shiftId}` : null })),
    ...card.payments.map(p => ({ at: p.createdAt, type: (p.amount > 0 ? 'USED' : 'BACK') as 'USED' | 'BACK', amount: -p.amount, note: null, number: p.order?.orderNumber ?? p.return!.number, href: `/admin/till/sales/${p.order?.id ?? p.return!.orderId}` }))].sort((a, b) => +a.at - +b.at)
  return { card, left: rest, state, moves }
}
