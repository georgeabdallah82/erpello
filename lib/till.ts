import { feeOf } from '@/lib/lists'
import { nextShare, share, type Pack } from '@/lib/packs'
import { MAX_LBP, lineAmounts } from '@/lib/receivables'
import { userError } from '@/lib/user-error'
import { addLines, vatOf } from '@/lib/vat'

// The till's arithmetic, the same on the screen and on the server, so what the cashier sees is what is recorded. No database
// here. Dollars are whole cents, pounds are whole pounds. See docs/decisions/021-till.md.
export const TENDERS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'ACCOUNT', 'GIFT_CARD', 'POINTS'] as const
export type Tender = typeof TENDERS[number]
// EXCHANGE: what came back, worth something toward a new sale. It moves no money and nobody picks it.
export type Way = Tender | 'EXCHANGE'
export const MOVEMENTS = ['CASH_IN', 'PETTY_CASH', 'DEPOSIT', 'WITHDRAWAL'] as const
export type Movement = typeof MOVEMENTS[number]
export const CHANGE = ['BOTH', 'USD', 'LBP'] as const
export type Change = typeof CHANGE[number]
export const MAX_SALE_LINES = 100

// ---- What a sale comes to ----
// `cut`: what a promotion takes off the line (lib/promotions.ts).
export type SaleLine = { quantity: number; unitPrice: number; listPrice: number; pack: Pack | null; measure: string; vatBps: number; cut?: number }
// `min`: what the sale has to come to before a discount code counts.
export type Off = { percent?: number | null; amount?: number | null; min?: number | null } | null
// A discount on the whole sale is shared over its lines, so each line's VAT is right and a returned item is worth what was
// paid for it. `given`: everything given away, by the discount and by prices lowered by hand, promotions not counted; `list`: what it should have been.
// `fees` are worked out from the goods after the discount and come on top. `took`: what a till without internet took for it.
export type SaleFee = { amount: number | null; bps: number | null; vatBps: number; took?: number }
export function priceSale(lines: SaleLine[], off: Off, included: boolean, fees: SaleFee[] = []) {
  const at = (l: SaleLine, unitPrice: number) => lineAmounts({ ...l, unitPrice, discountBps: 0, vatBps: 0 }, included).total
  const promoted = lines.map(l => Math.min(l.cut ?? 0, at(l, l.unitPrice))), full = lines.map((l, i) => at(l, l.unitPrice) - promoted[i]), subtotal = full.reduce((a, b) => a + b, 0), list = lines.reduce((n, l) => n + at(l, l.listPrice), 0)
  const discount = subtotal < (off?.min ?? 0) ? 0 : Math.min(subtotal, off?.percent ? share(subtotal, Math.round(off.percent * 100), 10_000) : off?.amount ?? 0)
  let before = 0
  const priced = lines.map((l, i) => { const cut = nextShare(discount, before, full[i], subtotal), total = full[i] - cut; before += full[i]; return { discount: cut, total, vatAmount: vatOf(total, l.vatBps, included) } })
  const extra = fees.map(f => { const total = f.took ?? feeOf(f, subtotal - discount); return { total, vatAmount: vatOf(total, f.vatBps, included) } })
  return { lines: priced, fees: extra, subtotal, discount, list, given: list - subtotal - promoted.reduce((a, b) => a + b, 0) + discount, ...addLines([...priced, ...extra], included) }
}

// ---- Pounds ----
// Counted down to the cent when they come in, and down to the smallest note when they go out; a total to pay is rounded up.
export const poundsIn = (lbp: number, rate: number) => Math.floor(lbp * 100 / rate)
export const poundsOut = (cents: number, rate: number, step: number) => Math.floor(cents * rate / 100 / step) * step
export const poundsDue = (cents: number, rate: number, step: number) => Math.ceil(cents * rate / 100 / step) * step

export type Row = { method: Way; amount: number; lbp: number | null }
export type Paid = Partial<Record<Tender, number | null>>
export type Settled = { rows: Row[]; left: number; change: { usd: number; lbp: number } | null }
// How a sale is paid. Card, transfer and account are taken as they are. Cash in dollars and pounds may be more: the rest is the
// change, in dollars, in pounds, or whole dollars with the cents in pounds (BOTH). Rows always add up to the total. `left`: still to pay.
export function settle(total: number, paid: Paid, opts: { rate: number | null; step: number; change: Change }): Settled {
  const n = (m: Tender) => { const v = paid[m] ?? 0; if (!Number.isSafeInteger(v) || v < 0 || v > (m === 'CASH_LBP' ? MAX_LBP : 100_000_000)) throw userError('bills.err.amount'); return v }
  const usd = n('CASH'), lbp = n('CASH_LBP'), exact = (['CARD', 'BANK_TRANSFER', 'ACCOUNT', 'GIFT_CARD', 'POINTS'] as const).map(m => [m, n(m)] as const), rate = opts.rate
  if (lbp && !rate) throw userError('till.err.noRate', 409)
  const taken = exact.reduce((a, [, v]) => a + v, 0)
  if (taken > total) throw userError('till.err.over')
  const owed = total - taken, worth = lbp ? poundsIn(lbp, rate!) : 0
  // Up to half a note short in pounds is let go, as a cashier would.
  const slack = lbp ? Math.ceil(opts.step * 50 / rate!) : 0, short = owed - usd - worth, left = short > slack ? short : 0
  const rows: Row[] = [...(usd ? [{ method: 'CASH' as const, amount: usd, lbp: null }] : []), ...(lbp ? [{ method: 'CASH_LBP' as const, amount: worth + (left ? 0 : Math.max(0, short)), lbp }] : []), ...exact.filter(([, v]) => v).map(([method, amount]) => ({ method, amount, lbp: null }))]
  const over = left ? 0 : Math.max(0, -short)
  if (!over) return { rows: rows.filter(r => r.amount), left, change: null }
  const dollars = !rate || opts.change === 'USD' ? over : opts.change === 'LBP' ? 0 : Math.floor(over / 100) * 100, rest = over - dollars, pounds = rest ? poundsOut(rest, rate!, opts.step) : 0
  if (dollars) rows.push({ method: 'CASH', amount: -dollars, lbp: null })
  if (rest) rows.push({ method: 'CASH_LBP', amount: -rest, lbp: -pounds })
  return { rows: rows.filter(r => r.amount), left: 0, change: { usd: dollars, lbp: pounds } }
}

// ---- Taking back ----
// What `count` more of a line are worth after `before` of them, with their VAT. The parts always make up the line.
export function backWorth(l: { quantity: number; totalPrice: number; vatAmount: number }, before: number, count: number) {
  return { total: nextShare(l.totalPrice, before, count, l.quantity), vatAmount: nextShare(l.vatAmount, before, count, l.quantity) }
}
// How a return is given back. Money goes back only as far as money was paid; the rest goes back on the customer's account.
// By card or transfer no more than came in that way. What a gift card paid goes back on that card, never out as money. What points
// paid comes back last, as points.
export function giveBack(all: number, method: Tender, moved: { method: string; amount: number }[], opts: { rate: number | null; step: number }): Row[] {
  const sum = (keep: (m: string) => boolean) => moved.filter(p => keep(p.method)).reduce((n, p) => n + p.amount, 0)
  const other = Math.max(0, sum(m => m !== 'POINTS')), points = Math.max(0, all - other), value = all - points
  if (points > Math.max(0, sum(m => m === 'POINTS')) || (method === 'POINTS' && value)) throw userError('till.err.route', 409)
  const gifts = Math.max(0, sum(m => m === 'GIFT_CARD')), came = Math.max(0, sum(m => m !== 'ACCOUNT' && m !== 'GIFT_CARD' && m !== 'POINTS'))
  if (method === 'GIFT_CARD' && value > gifts && came) throw userError('till.err.route', 409)
  const money = method === 'ACCOUNT' || method === 'GIFT_CARD' ? 0 : Math.min(value, came), card = method === 'ACCOUNT' ? 0 : Math.min(value - money, gifts), rest = value - money - card
  if ((method === 'CARD' || method === 'BANK_TRANSFER') && money > sum(m => m === method)) throw userError('till.err.route', 409)
  if (method === 'CASH_LBP' && !opts.rate) throw userError('till.err.noRate', 409)
  return [...(money ? [{ method, amount: -money, lbp: method === 'CASH_LBP' ? -poundsOut(money, opts.rate!, opts.step) : null }] : []), ...(card ? [{ method: 'GIFT_CARD' as const, amount: -card, lbp: null }] : []), ...(rest ? [{ method: 'ACCOUNT' as const, amount: -rest, lbp: null }] : []), ...(points ? [{ method: 'POINTS' as const, amount: -points, lbp: null }] : [])]
}

// Goods that come back in the sale that takes their place: `total` is what the new sale comes to. Their worth pays for it first, and what is left of
// it goes back as any return does. A sale paid on an account, with a gift card or with points is taken back first, so each gets its own.
export function swap(worth: number, total: number, method: Tender, moved: { method: string; amount: number }[], opts: { rate: number | null; step: number }) {
  if ((['ACCOUNT', 'GIFT_CARD', 'POINTS'] as const).some(m => moved.filter(p => p.method === m).reduce((n, p) => n + p.amount, 0))) throw userError('exchange.err.paid', 409)
  const used = Math.min(worth, total), rest = worth - used
  return { used, rows: [{ method: 'EXCHANGE' as const, amount: -used, lbp: null }, ...(rest ? giveBack(rest, method, [...moved, { method: 'EXCHANGE', amount: -used }], opts) : [])] as Row[] }
}

// What the drawer was off by, in cents: dollars, and pounds at the day's rate.
export const offBy = (usd: number, lbp: number, rate: number | null) => usd + (rate && lbp ? Math.sign(lbp) * share(Math.abs(lbp), 100, rate) : 0)
