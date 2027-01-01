import { userError } from '@/lib/user-error'

// The barcode a shop's scale prints on weighed goods: an EAN-13 that starts with 2 and holds the item's number and the weight, or
// the price, inside it. Scales write it in different ways, so each company says how its own does. No database here: the till uses
// the same without internet. See docs/decisions/034-counter.md.
export const SCALE_VALUES = ['WEIGHT', 'PRICE'] as const
// `starts`: its first digits. `digits`: how long the item's number is. `skip`: digits after it that mean nothing (some scales put a
// check digit there). The rest, before the last check digit, is grams or dollar cents.
export type ScaleRule = { starts: string; digits: number; skip: number; value: typeof SCALE_VALUES[number] }
export const valueDigits = (r: Pick<ScaleRule, 'starts' | 'digits' | 'skip'>) => 12 - r.starts.length - r.digits - r.skip

function ruleOf(raw: unknown): ScaleRule | null {
  const x = (raw ?? {}) as Record<string, unknown>, value = SCALE_VALUES.find(v => v === x.value), starts = String(x.starts ?? ''), digits = x.digits, skip = x.skip
  if (!value || !/^2\d{0,2}$/.test(starts) || !Number.isInteger(digits) || !Number.isInteger(skip)) return null
  const rule = { starts, digits: digits as number, skip: skip as number, value }
  return rule.digits >= 3 && rule.digits <= 6 && rule.skip >= 0 && rule.skip <= 1 && valueDigits(rule) >= 4 && valueDigits(rule) <= 6 ? rule : null
}
// As it is stored. Anything else counts as no scale.
export const knownRule = ruleOf
export function readRule(raw: unknown): ScaleRule | null {
  if (raw == null) return null
  return ruleOf(raw) ?? (() => { throw userError('scale.err.rule') })()
}

const check = (body: string) => (10 - [...body].reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0) % 10) % 10
export type Weighed = { codes: string[]; value: number; kind: ScaleRule['value'] }
// What a scanned barcode says, if it is one of the scale's. `codes`: the item's number as it is printed, and without its first zeros.
export function readScale(raw: string, rule: ScaleRule | null): Weighed | null {
  const code = raw.trim()
  if (!rule || !/^\d{13}$/.test(code) || !code.startsWith(rule.starts) || check(code.slice(0, 12)) !== Number(code[12])) return null
  const at = rule.starts.length, item = code.slice(at, at + rule.digits), value = Number(code.slice(at + rule.digits + rule.skip, 12)), bare = item.replace(/^0+/, '')
  return bare && value ? { codes: [...new Set([item, bare])], value, kind: rule.value } : null
}
// How many grams that is. A price is turned back into a weight at today's price of a kilo, so the sale can come out a few cents away
// from the label when a gram costs more than a cent.
export const gramsOf = (w: Weighed, perKilo: number) => (w.kind === 'WEIGHT' ? w.value : perKilo > 0 ? Math.max(1, Math.round(w.value * 1000 / perKilo)) : 0)
type Item = { measure: string; pack: unknown; prices: { size: number | null; price: number }[] }
// Only goods sold by the kilo, once each.
export const weigh = <T extends Item>(found: T[], w: Weighed): (T & { weighed: number })[] => found.flatMap(i => { const grams = i.measure === 'KG' && !i.pack ? gramsOf(w, i.prices.find(p => p.size === null)?.price ?? 0) : 0; return grams ? [{ ...i, weighed: grams }] : [] })
