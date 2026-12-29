// Supplier bills and payments, the arithmetic and the words both the server and the screens need. No database here.
// Money is whole cents of the company's currency. What is paid and owed is worked out in lib/payables-server.ts.
export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE', 'OTHER'] as const
export type PaymentMethod = typeof PAYMENT_METHODS[number]
// How a supplier pays money back for returned goods.
export const REFUND_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD'] as const
export const BILL_VIEWS = ['open', 'overdue', 'paid', 'void', 'all'] as const
// The board's columns. Two of them, what is due soon and what is due later, share the list's "open" with what is late.
export const BILL_COLUMNS = ['later', 'soon', 'overdue', 'paid'] as const
export const SOON_DAYS = 7
export type BillView = typeof BILL_VIEWS[number] | typeof BILL_COLUMNS[number]
export const billView = (v: unknown): BillView => [...BILL_VIEWS, ...BILL_COLUMNS].find(x => x === v) ?? 'open'
export type BillStatus = 'OPEN' | 'PART_PAID' | 'PAID' | 'VOID'
export const BILL_PILL: Record<BillStatus, string> = { OPEN: 'pill pill-wait', PART_PAID: 'pill pill-wait', PAID: 'pill pill-ok', VOID: 'pill' }
export const MAX_AMOUNT = 1_000_000_000 // 10,000,000.00
export const MAX_BILL_LINES = 100

const DAY = 86_400_000, at = (day: string) => Date.parse(`${day}T00:00:00Z`)
export const addDays = (day: string, days: number) => new Date(at(day) + days * DAY).toISOString().slice(0, 10)
// A bill due today is not late until tomorrow.
export const daysLate = (dueOn: string, today: string) => Math.max(0, Math.round((at(today) - at(dueOn)) / DAY))

// The return's share of the bill's VAT, never more than what is left of it after earlier returns.
export function returnVat(p: { billTotal: number; billVat: number; vatReturned: number; goods: number }) {
  const billGoods = p.billTotal - p.billVat
  if (p.billVat <= 0 || p.goods <= 0 || billGoods <= 0) return 0
  return Math.max(0, Math.min(p.billVat - p.vatReturned, Math.round(p.billVat * p.goods / billGoods)))
}

// A supplier's statement: every bill and payment with what was owed after it. Positive: the company owes; negative: it
// has paid ahead. A voided one is listed but changes nothing.
export type StatementRow = { kind: 'BILL' | 'PAYMENT'; id: string; number: string; day: string; createdAt: Date; amount: number; method: string | null; reference: string | null; billId: string | null; voidReason: string | null; voided: boolean }
export function statement(opening: number, rows: StatementRow[]) {
  let balance = opening, billed = 0, paid = 0
  const lines = [...rows].sort((a, b) => a.day.localeCompare(b.day) || +a.createdAt - +b.createdAt || a.number.localeCompare(b.number)).map(r => {
    const amount = r.voided ? 0 : r.amount
    if (r.kind === 'BILL') { balance += amount; billed += amount } else { balance -= amount; paid += amount }
    return { ...r, balance }
  })
  return { opening, lines, billed, paid, closing: balance }
}
