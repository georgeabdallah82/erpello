import type { Tender } from './till'

// The number keys of the till. What was pressed is kept as text, so "1." and "0.5" can be typed a key at a time.
export type Key = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'back'
export const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
// The next text, or the same one when the key doesn't fit. `decimals`: how many digits after the point.
export function pressKey(text: string, key: Key, decimals: number): string {
  if (key === 'back') return text.slice(0, -1)
  if (key === '.') return !decimals || text.includes('.') ? text : `${text || '0'}.`
  const [whole, part] = text.split('.')
  if (part !== undefined) return part.length >= decimals ? text : text + key
  return whole.length >= 9 ? text : whole === '0' ? key : text + key
}
export const centsTyped = (text: string) => Math.round(Number(text || 0) * 100)
// How many are sold, from what was typed: packs of `size`, pieces, or kilos kept in thousandths. Nothing yet = null.
export const countTyped = (text: string, scale: number, size: number | null) => Math.round(Number(text || 0) * (size ?? scale)) || null
// A line's price with a percentage off, or null for its usual price.
export const priceAfter = (listed: number, percent: number) => (percent > 0 ? Math.round(listed * (100 - Math.min(100, percent)) / 100) : null)
// Notes a customer hands over, to press once each.
export const NOTES: Record<'CASH' | 'CASH_LBP', number[]> = { CASH: [1000, 2000, 5000, 10000], CASH_LBP: [50_000, 100_000, 500_000, 1_000_000] }
export const isCash = (m: Tender): m is 'CASH' | 'CASH_LBP' => m === 'CASH' || m === 'CASH_LBP'
