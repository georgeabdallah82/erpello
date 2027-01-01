import type { Pack } from '@/lib/packs'
import { readScale, weigh, type ScaleRule } from '@/lib/scale-labels'
import type { TillItem } from '@/lib/till-server'

// The till without internet: finding items in the list kept on this computer, and what a sale kept there looks like. No database.
export const LATE_METHODS = ['CASH', 'CASH_LBP'] as const
// `codes`: every barcode and SKU that means this item, with the pack a barcode is on.
// `hidden`: no tile, but found when it is looked for.
export type KeptItem = TillItem & { hidden?: boolean; codes: { code: string; pack: Pack | null }[] }
export type KeptList = { at: string; items: KeptItem[] }
// What no longer matched when a sale made offline reached Erpello. Shown with the text `till.check.<what>`.
export const CHECKS = ['price', 'promo', 'notOnSale', 'pack', 'discount', 'fee', 'rate', 'vat', 'stock', 'serial', 'clock', 'shift'] as const
export type Check = { what: typeof CHECKS[number]; vars: Record<string, string> }
export const readChecks = (raw: unknown): Check[] => Array.isArray(raw) ? raw.filter((c): c is Check => CHECKS.includes(c?.what) && typeof c?.vars === 'object') : []

const low = (s: string) => s.toLowerCase()
// The same finds as the server's: a whole barcode or SKU finds exactly its item, with its pack; otherwise names and SKUs that hold the words.
export function findKept(list: KeptItem[], raw: string, category = '', scale: ScaleRule | null = null): TillItem[] {
  const q = low(raw.trim())
  if (!q) return list.filter(i => !i.hidden && (!category || i.categories?.includes(category))).slice(0, 60)
  const exact = list.flatMap(i => { const hit = i.codes.find(c => low(c.code) === q); return hit ? [{ ...i, exact: true, pack: hit.pack }] : [] })
  if (exact.length) return exact
  const label = readScale(q, scale)
  if (label) return weigh(list.flatMap(i => { const hit = i.codes.find(c => label.codes.includes(c.code)); return hit ? [{ ...i, exact: true, pack: hit.pack }] : [] }), label)
  return q.length < 2 ? [] : list.filter(i => low(i.name).includes(q) || low(i.sku).includes(q)).slice(0, 25)
}
// On the receipt of a sale that has no number yet; the sale can be found by it later.
export const lateNumber = (clientRef: string) => `OFF-${clientRef.replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase()}`
