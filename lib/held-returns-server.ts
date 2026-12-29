import { db } from '@/lib/prisma'
import { readSerials } from '@/lib/serials'
import { TIMES, readQuantity } from '@/lib/stock'
import { MAX_SALE_LINES, TENDERS, type Tender } from '@/lib/till'
import { returnable } from '@/lib/till-server'
import { userError } from '@/lib/user-error'

// A return written down and left for later: the customer went for the receipt, a manager has to look. Nothing moves until someone
// finishes it on the sale's page, as any return (createReturn), which also ends it here. A sale has one at a time.
export type HeldLine = { id: string; quantity: number; goods: boolean; serials: string[] }
export const heldLines = (raw: unknown) => (Array.isArray(raw) ? raw as HeldLine[] : [])
export async function holdReturn(actorId: string, saleId: string, input: Record<string, unknown>) {
  const reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), method: Tender | undefined = TENDERS.find(m => m === input.method)
  if (reason.length < 3) throw userError('receive.err.reason')
  if (!method) throw userError('bills.err.method')
  const lines: HeldLine[] = (Array.isArray(input.lines) ? input.lines.slice(0, MAX_SALE_LINES) as Record<string, unknown>[] : []).map(l => ({ id: String(l?.id ?? ''), quantity: readQuantity(l?.quantity, 0, 'KG'), goods: l?.goods === true, serials: readSerials(l?.serials) })).filter(l => l.quantity)
  if (!lines.length || new Set(lines.map(l => l.id)).size !== lines.length) throw userError('credits.err.nothing')
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS ok FROM "Order" WHERE "id" = ${saleId} FOR UPDATE`
    const found = await returnable(saleId, tx)
    if (!found) throw userError('till.err.noSale', 404)
    for (const l of lines) { const line = found.lines.find(x => x.id === l.id); if (!line) throw userError('error.invalid'); if (l.quantity > line.left) throw userError('returns.held.err.gone', 409) }
    const now = found.sale.heldReturns[0], data = { lines, reason, method }
    return { sale: found.sale, held: now ? await tx.heldReturn.update({ where: { id: now.id }, data }) : await tx.heldReturn.create({ data: { ...data, orderId: saleId, heldById: actorId } }) }
  }, TIMES)
}
// Not needed after all. What was written stays, with who ended it.
export async function dropHeld(actorId: string, id: string) {
  const { count } = await db.heldReturn.updateMany({ where: { id, status: 'HELD' }, data: { status: 'DROPPED', endedAt: new Date(), endedById: actorId } })
  if (!count) throw userError('returns.held.err.ended', 409)
  return db.heldReturn.findUniqueOrThrow({ where: { id }, include: { order: { select: { orderNumber: true } } } })
}
export async function heldList() {
  const rows = await db.heldReturn.findMany({ where: { status: 'HELD' }, orderBy: { createdAt: 'asc' }, take: 200, include: { order: { select: { orderNumber: true, customer: { select: { name: true } }, items: { select: { id: true, name: true, measure: true } } } } } })
  const who = new Map((await db.user.findMany({ where: { id: { in: rows.map(r => r.heldById) } }, select: { id: true, name: true } })).map(u => [u.id, u.name]))
  return rows.map(r => ({ id: r.id, saleId: r.orderId, sale: r.order.orderNumber, customer: r.order.customer?.name ?? null, at: r.createdAt, by: who.get(r.heldById) ?? null, reason: r.reason, lines: heldLines(r.lines).flatMap(l => { const i = r.order.items.find(x => x.id === l.id); return i ? [{ id: l.id, name: i.name, measure: i.measure, quantity: l.quantity }] : [] }) }))
}
