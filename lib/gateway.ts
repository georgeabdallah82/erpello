// What Areeba's card gateway (Mastercard Gateway) says about a payment, read strictly.
export type GatewayOrder = { status: string; amount: number | null; currency: string; captured: number | null; authorized: number | null }
export type Verdict = { status: 'pending' | 'paid' | 'failed' | 'review'; reason: string }
// Its own test accounts are named TEST...: they take no money.
export const isTestMerchant = (merchantId: string) => /^TEST/i.test(merchantId)
export const PAYMENT_REF = /^INVPAY-[A-Z0-9]{16}$/

const major = (v: unknown) => { const n = Number(v); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? null : n }
export function gatewayOrderFrom(body: Record<string, any>): GatewayOrder {
  // The order itself; some versions put it inside "order".
  const o = body.order && typeof body.order === 'object' ? body.order : body
  return { status: String(o.status || '').toUpperCase(), amount: major(o.amount), currency: String(o.currency || '').toUpperCase(), captured: major(o.totalCapturedAmount), authorized: major(o.totalAuthorizedAmount) }
}
const FAILED = ['FAILED', 'CANCELLED', 'AUTHENTICATION_UNSUCCESSFUL', 'REFUNDED', 'EXCESSIVELY_REFUNDED'], REVIEW = ['AUTHORIZED', 'PARTIALLY_CAPTURED', 'PARTIALLY_REFUNDED', 'CHARGEBACK_PROCESSED', 'DISPUTED']
// Paid only when the gateway captured exactly this amount, in this currency (cents). Money that is held, partly taken, or another
// amount is for a person to look at, never paid.
export function verdictOn(order: GatewayOrder, want: { amount: number; currency: string }): Verdict {
  const cents = (n: number | null) => (n === null ? null : Math.round(n * 100)), said = (n: number | null) => `${n ?? '?'} ${order.currency}`.trim()
  if (order.status === 'CAPTURED') {
    const captured = order.captured ?? order.amount
    if (order.currency !== want.currency.toUpperCase() || cents(captured) !== want.amount) return { status: 'review', reason: `CAPTURED ${said(captured)}` }
    if (order.amount !== null && cents(order.amount) !== want.amount) return { status: 'review', reason: `CAPTURED ${said(captured)} / ${said(order.amount)}` }
    return { status: 'paid', reason: '' }
  }
  if (FAILED.includes(order.status)) return { status: 'failed', reason: order.status }
  if (REVIEW.includes(order.status)) return { status: 'review', reason: `${order.status} ${said(order.status === 'AUTHORIZED' ? order.authorized ?? order.amount : order.captured ?? order.amount)}` }
  return { status: 'pending', reason: '' }
}
