import { qty, scaleOf } from '@/lib/measures'
import type { MessageKey, Vars } from '@/lib/i18n'

// Boxes, cartons and the like. Stock is always counted in pieces; a pack is only a way to say how many. A line bought in
// packs keeps the pack's name and size, and its exact total: a box of 12 at $10.00 is $10.00, though a piece is $0.83.
// See docs/decisions/015-packs.md. No database here.
export type Pack = { name: string; size: number }
export const MAX_PACKS = 10, MAX_PACK_SIZE = 100_000, MAX_PACK_WEIGHT = 10_000_000 // 10,000 kg

// What `part` of `whole` pieces is worth, when all of them are worth `total`, to the nearest cent. The database has the same
// (share_of), so whole numbers all the way: ordinary numbers are not exact this large.
export function share(total: number, part: number, whole: number): number {
  if (!whole) return 0
  const w = BigInt(whole), two = BigInt(2)
  return Number((two * BigInt(total) * BigInt(part) + w) / (two * w))
}
// What the next `count` pieces are worth after `before` of them. The parts always make up the whole.
export const nextShare = (total: number, before: number, count: number, whole: number) => share(total, before + count, whole) - share(total, before, whole)
// The price of one, as the supplier says it: of a pack, or of a piece.
export const priceEach = (l: { quantity: number; total: number; unitCost: number; packSize: number | null }) => (l.packSize ? share(l.total, l.packSize, l.quantity) : l.unitCost)

// What `n` is worth, when a whole one (a piece, or 1000 grams) costs `cost`.
export const worth = (n: number, cost: number, measure?: string | null) => (scaleOf(measure) === 1 ? n * cost : share(cost, n, 1000))
// "2 x Box (12) + 3", "1 x Sack (25 kg)", or just "27".
export function packText(pieces: number, l: { packName: string | null; packSize: number | null; measure?: string | null }, t: (key: MessageKey, vars?: Vars) => string = key => key): string {
  const said = (n: number) => qty(t, n, l.measure)
  if (!l.packSize || !l.packName) return said(pieces)
  const n = Math.floor(pieces / l.packSize), loose = pieces % l.packSize
  if (!n) return said(pieces)
  const text = `${n} × ${l.packName} (${said(l.packSize)})`
  return loose ? `${text} + ${said(loose)}` : text
}
