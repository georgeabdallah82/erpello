import type { MessageKey, Vars } from '@/lib/i18n'

// What a product is counted in. Pieces are whole. Kilos, litres and metres are kept in thousandths (grams, for a kilo), so
// every quantity everywhere is a whole number and nothing is lost in fractions. Costs and prices are for one kilo, litre or
// metre. See docs/decisions/016-measures.md. No database here; measure_scale and stock_worth in the database are the same.
export const MEASURES = ['PIECE', 'KG', 'L', 'M'] as const
export type Measure = typeof MEASURES[number]
export const measureOf = (raw: unknown): Measure => MEASURES.find(m => m === raw) ?? 'PIECE'
export const scaleOf = (measure: string | null | undefined) => (!measure || measure === 'PIECE' ? 1 : 1000)
// As a person writes it: 1500 grams are 1.5.
export const inUnits = (n: number, measure: string | null | undefined) => n / scaleOf(measure)

type Say = (key: MessageKey, vars?: Vars) => string
const unit = (t: Say, measure: string) => t(`measure.${measureOf(measure)}`)
// "12", or "1.5 kg" (a space that never breaks over two lines).
export const qty = (t: Say, n: number, measure: string | null | undefined) => (scaleOf(measure) === 1 ? String(n) : `${inUnits(n, measure)}\u00a0${unit(t, measure!)}`)
// "12 pieces", or "1.5 kg".
export const qtyWords = (t: Say, n: number, measure: string | null | undefined) => (scaleOf(measure) === 1 ? t('packs.pieces', { n }) : qty(t, n, measure))
// Under a price or a cost: "per kg", and nothing for pieces.
export const per = (t: Say, measure: string | null | undefined) => (scaleOf(measure) === 1 ? '' : t('measure.per', { unit: unit(t, measure!) }))

// Pieces and kilos don't add up, so a total keeps them apart: "12 + 3.5 kg", or in words "12 pieces, 3.5 kg".
export type Sums = { pieces: number; KG: number; L: number; M: number }
export function addUp(rows: { n: number; measure: string | null | undefined }[]): Sums {
  const sums: Sums = { pieces: 0, KG: 0, L: 0, M: 0 }
  for (const r of rows) { const m = measureOf(r.measure); sums[m === 'PIECE' ? 'pieces' : m] += r.n }
  return sums
}
export const anySum = (s: Sums) => s.pieces + s.KG + s.L + s.M > 0
export function sumText(t: Say, s: Sums, words = false): string {
  const said = (['KG', 'L', 'M'] as const).filter(m => s[m]).map(m => `${inUnits(s[m], m).toLocaleString('en-US')}\u00a0${unit(t, m)}`), n = s.pieces.toLocaleString('en-US')
  return [...(s.pieces || !said.length ? [words ? t('packs.pieces', { n }) : n] : []), ...said].join(words ? ', ' : ' + ')
}
