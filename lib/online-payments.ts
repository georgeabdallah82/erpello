import { companyToday, readDay } from '@/lib/batches'
import { hasFeature } from '@/lib/company/features'
import { audit } from '@/lib/audit'
import { PAYMENT_REF, isTestMerchant, verdictOn } from '@/lib/gateway'
import { gateway, gatewayOrder, openCheckout } from '@/lib/gateway-server'
import { db } from '@/lib/prisma'
import { holdCustomer, openOf, owedBy, writePayment } from '@/lib/receivables-server'
import { TIMES } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// A customer pays an invoice by card from its private link (docs/decisions/025-links.md).
// - One InvoicePayment for each try, written before the gateway is asked for its page: whatever it takes has a record to match.
// - Paid only when the gateway itself says it took exactly that amount. Nobody's word is taken for it: the way back, the gateway's
//   message, the night's work and "Check" only make us ask.
// - Paid makes one receipt on the customer's account, by card, that names the invoice. Money for an invoice that was paid another way
//   meanwhile, or voided, is still theirs: it stays as money paid ahead, and the activity log says so.
type Source = 'back' | 'message' | 'page' | 'night' | 'staff' | 'start'
const DAY = 86_400_000, LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const newRef = () => `INVPAY-${[...crypto.getRandomValues(new Uint8Array(16))].map(b => LETTERS[b % LETTERS.length]).join('')}`

export async function takesCards() {
  if (!await hasFeature('onlinePayment')) return null
  const row = await db.paymentGateway.findUnique({ where: { id: 1 }, select: { active: true, merchantId: true } }); return row?.active ? { test: isTestMerchant(row.merchantId) } : null }

export async function startCardPayment(invoiceId: string, origin: string, link: string) {
  const g = await gateway()
  if (!g?.active || !await hasFeature('onlinePayment')) throw userError('pay.err.off', 409)
  // An earlier try may have gone through without the customer coming back: the same money isn't asked for twice.
  await settleRecent(invoiceId, 'start')
  const attempt = await db.$transaction(async tx => {
    const found = await tx.customerInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { userId: true } })
    await holdCustomer(tx, found.userId)
    const invoice = await tx.customerInvoice.findUniqueOrThrow({ where: { id: invoiceId } }), amount = invoice.voidedAt ? 0 : await openOf(tx, invoice)
    if (invoice.voidedAt) throw userError('pay.err.voided', 409)
    if (amount < 1) throw userError('pay.err.paid', 409, 'ALREADY_PAID')
    return { ...await tx.invoicePayment.create({ data: { invoiceId, userId: invoice.userId, gatewayRef: newRef(), provider: 'areeba', merchantId: g.merchantId, amount, currency: invoice.currency } }), number: invoice.number }
  }, TIMES)
  try {
    const checkout = await openCheckout(g, { ref: attempt.gatewayRef, amount: attempt.amount, currency: attempt.currency, description: attempt.number, origin, back: `/api/link/${link}/paid?ref=${attempt.gatewayRef}` })
    await db.invoicePayment.update({ where: { id: attempt.id }, data: { sessionId: checkout.session } })
    return checkout
  } catch (e) {
    // No page was opened, so nobody can pay on it.
    await db.invoicePayment.updateMany({ where: { id: attempt.id, sessionId: null }, data: { status: 'failed' } })
    console.error('[pay] no secure page', e instanceof Error ? e.message : '')
    throw userError('pay.err.start', 502)
  }
}

// Asks the gateway about one try and records what it says. `invoiceId`: only if it is a try to pay that one.
export async function settlePayment(ref: unknown, source: Source, invoiceId?: string) {
  if (typeof ref !== 'string' || !PAYMENT_REF.test(ref)) return null
  const p = await db.invoicePayment.findUnique({ where: { gatewayRef: ref } })
  if (!p || (invoiceId && p.invoiceId !== invoiceId)) return null
  if (p.status === 'paid' || p.status === 'test') return p
  const g = await gateway()
  // Only the account it was made with knows it.
  if (g?.merchantId !== p.merchantId) { if (source === 'staff') throw userError('pay.err.other', 409); return p }
  const order = await gatewayOrder(g, ref), verdict = order ? verdictOn(order, p) : { status: 'pending' as const, reason: '' }
  if (verdict.status === 'paid') return isTestMerchant(p.merchantId) ? db.invoicePayment.update({ where: { id: p.id }, data: { status: 'test' } }) : recordPaid(p.id, source)
  // The gateway's page is long closed and nobody paid on it.
  const gone = verdict.status === 'pending' && p.createdAt.getTime() < Date.now() - 3 * DAY
  if ((verdict.status === 'failed' || gone) && p.status === 'pending') return db.invoicePayment.update({ where: { id: p.id }, data: { status: 'failed' } })
  if (verdict.status === 'review' && p.reviewReason !== verdict.reason) {
    await db.invoicePayment.update({ where: { id: p.id }, data: { status: 'review', reviewReason: verdict.reason.slice(0, 300) } })
    await audit(null, 'online.review', 'CustomerInvoice', p.invoiceId!, { reason: verdict.reason, ref, amount: p.amount, source })
  }
  return db.invoicePayment.findUniqueOrThrow({ where: { id: p.id } })
}
async function recordPaid(id: string, source: Source) {
  const onDay = readDay(await companyToday())!
  const done = await db.$transaction(async tx => {
    const { userId } = await tx.invoicePayment.findUniqueOrThrow({ where: { id }, select: { userId: true } })
    await holdCustomer(tx, userId)
    // Read again now that the customer is held: the way back and the gateway's message often come together.
    const p = await tx.invoicePayment.findUniqueOrThrow({ where: { id }, include: { invoice: true } }), invoice = p.invoice!
    if (p.status === 'paid') return { p, fresh: false as const }
    const { owed } = await owedBy(tx, userId), entry = await writePayment(tx, null, { method: 'CARD', amount: p.amount, lbp: null, rate: null, userId, invoiceId: invoice.voidedAt ? null : invoice.id, onDay, currency: p.currency, clientRef: `invpay:${id}`, reference: p.gatewayRef })
    return { p: await tx.invoicePayment.update({ where: { id }, data: { status: 'paid', entryId: entry.id, paidAt: new Date(), reviewReason: null } }), fresh: true as const, entry, invoice, ahead: Math.max(0, p.amount - owed) }
  }, TIMES)
  if (done.fresh) await audit(null, 'online.paid', 'CustomerInvoice', done.invoice.id, { number: done.entry.number, amount: done.p.amount, ref: done.p.gatewayRef, source, ...(done.ahead ? { ahead: done.ahead } : {}), ...(done.invoice.voidedAt ? { voided: true } : {}) })
  return done.p
}
// The last tries on an invoice that could still turn out paid. A gateway that doesn't answer is no reason to hide the invoice.
export async function settleRecent(invoiceId: string, source: Source) {
  const rows = await db.invoicePayment.findMany({ where: { invoiceId, status: { in: ['pending', 'failed'] }, sessionId: { not: null }, createdAt: { gte: new Date(Date.now() - DAY) } }, orderBy: { createdAt: 'desc' }, take: 3, select: { gatewayRef: true } })
  await Promise.all(rows.map(({ gatewayRef }) => settlePayment(gatewayRef, source).catch(e => console.error('[pay] not checked', gatewayRef, e instanceof Error ? e.message : ''))))
}
// Every night: whoever paid and closed the page before coming back, when the gateway's message didn't come either.
export async function settleWaiting(most = 300) {
  const rows = await db.invoicePayment.findMany({ where: { status: 'pending' }, orderBy: { createdAt: 'asc' }, take: most, select: { gatewayRef: true } }); let missed = 0
  for (const { gatewayRef } of rows) await settlePayment(gatewayRef, 'night').catch(e => { missed++; console.error('[pay] not checked', gatewayRef, e instanceof Error ? e.message : '') })
  return { asked: rows.length, missed }
}
export const triesOn = (invoiceId: string) => db.invoicePayment.findMany({ where: { invoiceId }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, gatewayRef: true, amount: true, status: true, reviewReason: true, createdAt: true, entryId: true } })
