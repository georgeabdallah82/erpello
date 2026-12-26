import type { MessageKey } from '@/lib/i18n'
import { MAX_CENTS } from '@/lib/money'

// Products > Change prices: raise or lower many prices at once, see every new price before anything is saved, and
// undo the last change. Prices are in cents. Sizes and colours with their own price change too; the others follow
// the product's price.
export const PRICE_MODES = ['up-percent', 'down-percent', 'up-amount', 'down-amount', 'set'] as const
export type PriceMode = typeof PRICE_MODES[number]
export const ROUNDINGS = ['none', 'whole', 'ninety-nine'] as const
export type Rounding = typeof ROUNDINGS[number]
export const COMPARE_RULES = ['keep', 'same', 'remove'] as const
export type CompareAtRule = typeof COMPARE_RULES[number]
export type PriceChange = { mode: PriceMode; value: number; rounding: Rounding; compareAt: CompareAtRule }
export const isPercent = (mode: PriceMode) => mode.endsWith('percent')

// `value` is a percent for the % modes, cents for the others.
export function changeError({ mode, value: v }: PriceChange): MessageKey | null {
  if (!Number.isFinite(v) || v <= 0) return 'prices.err.value'
  if (mode === 'down-percent' && v >= 100) return 'prices.err.free'
  if (mode === 'up-percent' && v > 1000) return 'prices.err.tooMuch'
  if (!isPercent(mode) && (v > MAX_CENTS || !Number.isInteger(v))) return 'products.err.price'
  return null
}
export function roundPrice(cents: number, rounding: Rounding) {
  if (rounding === 'whole') return Math.max(100, Math.round(cents / 100) * 100)
  // The nearest whole amount, minus one cent: 12.30 -> 11.99, 12.60 -> 12.99.
  if (rounding === 'ninety-nine') return Math.max(99, Math.round(cents / 100) * 100 - 1)
  return Math.round(cents)
}
export function newPrice(cents: number, change: Pick<PriceChange, 'mode' | 'value' | 'rounding'>) {
  const v = change.value
  const raw = change.mode === 'up-percent' ? cents * (1 + v / 100)
    : change.mode === 'down-percent' ? cents * (1 - v / 100)
      : change.mode === 'up-amount' ? cents + v
        : change.mode === 'down-amount' ? cents - v
          : v
  return Math.min(MAX_CENTS, raw <= 0 ? Math.round(raw) : roundPrice(raw, change.rounding))
}
// The "was" price shown crossed out: kept, moved by the same change, or removed. One that would end up at or under
// the new price is dropped (it would read as no discount).
export function newCompareAt(compareAt: number | null, price: number, change: PriceChange) {
  if (compareAt == null || change.compareAt === 'remove') return null
  const next = change.compareAt === 'same' && change.mode !== 'set' ? newPrice(compareAt, change) : compareAt
  return next > price ? next : null
}
export type PricedItem = { kind: 'product' | 'variant'; id: string; productId: string; name: string; variant: string; price: number; compareAt: number | null; cost: number | null }
export type PricePreview = PricedItem & { newPrice: number; newCompareAt: number | null; belowCost: boolean; problem: boolean }
export function previewPrices(items: PricedItem[], change: PriceChange): PricePreview[] {
  return items.map(item => {
    const price = newPrice(item.price, change)
    return { ...item, newPrice: price, newCompareAt: newCompareAt(item.compareAt, price, change), belowCost: !!item.cost && price < item.cost, problem: price < 1 }
  })
}
// What Undo puts back: the prices before the change, and what they became, so a price edited by hand since stays.
export const LAST_PRICE_CHANGE_KEY = 'products.lastPriceChange'
export type PriceUndoItem = Pick<PricePreview, 'kind' | 'id' | 'productId' | 'price' | 'compareAt' | 'newPrice' | 'newCompareAt'>
export type PriceUndo = { at: string; by: string; change: PriceChange; items: PriceUndoItem[] }
