import { share } from '@/lib/packs'

// VAT, worked out for each line on its own and always on the server, so a credit note takes back exactly what the invoice put on.
// Rates are in hundredths of a percent (1100 is 11%). No database here. See docs/decisions/020-invoices.md.
export const MAX_VAT = 5000
// The VAT of an amount: what is inside it, or what comes on top.
export const vatOf = (amount: number, bps: number, included: boolean) => (bps ? included ? amount - share(amount, 10_000, 10_000 + bps) : share(amount, bps, 10_000) : 0)
export type Amounts = { total: number; vatAmount: number }
// What the lines come to. `net`: without VAT.
export function addLines(lines: Amounts[], included: boolean) {
  const lineTotal = lines.reduce((n, l) => n + l.total, 0), vat = lines.reduce((n, l) => n + l.vatAmount, 0)
  return { net: included ? lineTotal - vat : lineTotal, vat, total: included ? lineTotal : lineTotal + vat }
}
// The same, tax by tax, highest rate first. `on`: what the VAT was worked out from.
export type TaxedLine = Amounts & { vatBps: number | null; taxName?: string | null }
export type TaxPart = { bps: number; name: string | null; on: number; vat: number }
export function taxParts(lines: TaxedLine[], included: boolean, usual = 0): TaxPart[] {
  const parts = new Map<string, TaxPart>()
  for (const l of lines) {
    const bps = l.vatBps ?? (l.vatAmount ? usual : 0), name = l.taxName ?? null, key = `${bps}:${name ?? ''}`, on = included ? l.total - l.vatAmount : l.total, p = parts.get(key)
    if (p) { p.on += on; p.vat += l.vatAmount } else parts.set(key, { bps, name, on, vat: l.vatAmount })
  }
  return [...parts.values()].sort((a, b) => b.bps - a.bps || (a.name ?? '').localeCompare(b.name ?? ''))
}
// As typed: 11, or 11.5. Null when it isn't a rate.
export function readRate(raw: unknown): number | null {
  const n = raw == null || raw === '' ? 0 : Number(raw), bps = Math.round(n * 100)
  return Number.isFinite(n) && bps >= 0 && bps <= MAX_VAT && Math.abs(bps - n * 100) < 1e-6 ? bps : null
}
