import type { MessageKey } from '@/lib/i18n'

// The documents a company prints for others, and what it may change on each. `kind` is the name of its counter; `prefix`: what its numbers
// start with unless the company chose. `with`: kinds whose numbers stand in the same list, so theirs must differ from any already used there.
export const PAPERS = [
  { kind: 'salesQuote', prefix: 'QT', name: 'quotes.quote' }, { kind: 'salesOrder', prefix: 'SO', name: 'orders.order' }, { kind: 'salesDelivery', prefix: 'DN', name: 'deliveries.slip' },
  { kind: 'customerInvoice', prefix: 'INV', name: 'invoices.invoice' }, { kind: 'debitNote', prefix: 'DB', name: 'debits.note' }, { kind: 'creditNote', prefix: 'CN', name: 'credits.note' },
  { kind: 'customerPayment', prefix: 'RCT', name: 'receive.receipt' }, { kind: 'purchaseOrder', prefix: 'PO', name: 'purchases.order' }, { kind: 'supplierDebit', prefix: 'SDN', name: 'debits.supplier' },
] as const satisfies { kind: string; prefix: string; name: MessageKey }[]
export type PaperKind = typeof PAPERS[number]['kind']
// Numbers of what is never printed for others, or that the till reads by their beginning: these never change, and nothing else may start like them.
export const FIXED_PREFIXES = ['GB', 'WO', 'GR', 'BILL', 'PAY', 'RET', 'S', 'R', 'SH', 'TR', 'ST', 'C', 'L']
export const PAPER_SIZES = ['A4', 'A5'] as const
export const PREFIX = /^[A-Z0-9](?:-?[A-Z0-9]){0,9}$/
export const cleanPrefix = (raw: unknown) => String(raw ?? '').trim().toUpperCase().replace(/-+$/, '')
export const numberOf = (prefix: string, value: number) => `${prefix}-${String(value).padStart(5, '0')}`
// How clearly a colour reads on white paper, as the accessibility rules count it: 4.5 is what small text needs.
export function contrast(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)
}
export const readsWell = (hex: string) => /^#[0-9a-f]{6}$/.test(hex) && contrast(hex) >= 4.5
