import { share, worth, type Pack } from '@/lib/packs'
import { vatOf, type Amounts } from '@/lib/vat'

// Customer invoices and payments, the arithmetic both the server and the screens need. No database here: what is paid and owed
// is worked out in lib/receivables-server.ts. Money is whole cents.
export const RECEIVE_METHODS = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const
export type ReceiveMethod = typeof RECEIVE_METHODS[number]
export const GIVE_BACK_METHODS = ['CASH', 'BANK_TRANSFER', 'CARD'] as const
export const MAX_LINES = 200, MIN_RATE = 1000, MAX_RATE = 10_000_000, MAX_LBP = 2_000_000_000
// Pounds for cents, and back, at so many pounds for a dollar.
export const lbpOf = (cents: number, rate: number) => share(cents, rate, 100)
export const centsOf = (lbp: number, rate: number) => share(lbp, 100, rate)
export const lbpText = (n: number) => `LBP\u00a0${n.toLocaleString('en-US')}`

// `quantity` is in pieces or thousandths; `unitPrice` is of a pack, or of a whole one.
export function lineAmounts(l: { quantity: number; unitPrice: number; pack: Pack | null; measure: string; discountBps: number; vatBps: number }, included: boolean): Amounts {
  const full = l.pack ? share(l.unitPrice, l.quantity, l.pack.size) : worth(l.quantity, l.unitPrice, l.measure), total = l.discountBps ? share(full, 10_000 - l.discountBps, 10_000) : full
  return { total, vatAmount: vatOf(total, l.vatBps, included) }
}

// A customer's statement: every line with what they owed after it. Less than zero: they have paid ahead. A voided line is
// listed but changes nothing.
export type AccountRow = { id: string; type: string; debit?: boolean; day: string; createdAt: Date; amount: number; number: string | null; method: string | null; reference: string | null; note: string | null; lbp: number | null; rate: number | null; saleId: string | null; invoiceId: string | null; invoice: string | null; voided: boolean; voidReason: string | null }
export function runAccount(opening: number, rows: AccountRow[]) {
  let balance = opening, charged = 0, paid = 0
  const lines = [...rows].sort((a, b) => a.day.localeCompare(b.day) || +a.createdAt - +b.createdAt || a.id.localeCompare(b.id)).map(r => {
    const n = r.voided ? 0 : r.amount
    balance += n; if (n > 0) charged += n; else paid -= n
    return { ...r, balance }
  })
  return { opening, lines, charged, paid, closing: balance }
}
