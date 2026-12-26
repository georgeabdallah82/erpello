import { scaleOf } from '@/lib/measures'
import { share } from '@/lib/packs'

// What a supplier asks (docs/decisions/018-supplier-prices.md). No database here: the order's page uses it too.
export type TheirPrice = { productId: string; variantId: string | null; packName: string | null; packSize: number | null; price: number }
type Unit = { productId: string; variantId: string | null }
type Pack = { name: string; size: number } | null

// Their price for an item bought this way. A size's own price goes before one for the whole product.
export function theirPrice(prices: TheirPrice[], unit: Unit, pack: Pack): number | null {
  const fits = prices.filter(p => p.productId === unit.productId && p.packName === (pack?.name ?? null) && p.packSize === (pack?.size ?? null))
  return (fits.find(p => p.variantId === unit.variantId) ?? fits.find(p => p.variantId === null))?.price ?? null
}
// The same price for a whole one (a piece, a kilo), to compare a box with a piece. Rounded, so only to show.
export const priceForOne = (p: { price: number; packSize: number | null }, measure: string) => (p.packSize ? share(p.price, scaleOf(measure), p.packSize) : p.price)
// What one costs from them, however they sell it: by the piece, else their smallest pack.
export function theirPriceForOne(prices: TheirPrice[], unit: Unit, measure: string): number | null {
  const single = theirPrice(prices, unit, null)
  if (single !== null) return single
  const own = prices.filter(p => p.productId === unit.productId && p.packSize && p.variantId === unit.variantId), all = prices.filter(p => p.productId === unit.productId && p.packSize && p.variantId === null)
  const [smallest] = (own.length ? own : all).sort((a, b) => a.packSize! - b.packSize!)
  return smallest ? priceForOne(smallest, measure) : null
}
