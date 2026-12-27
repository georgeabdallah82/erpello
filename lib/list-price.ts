import { scaleOf } from '@/lib/measures'
import { share, type Pack } from '@/lib/packs'
import { theirPrice, type TheirPrice } from '@/lib/their-prices'

// What a customer pays (docs/decisions/019-customers.md). No database here.
export type ListForPricing = { id: string; name: string; discountBps: number; items: TheirPrice[] }
export type Paid = { price: number; from: 'own' | 'list' | 'discount' }

// The price set on the list for exactly this size and pack; else the one for the whole product; else the list's percentage
// off the normal price; else the normal price. `own` is the normal price of a whole one (a piece, a kilo).
// A pack without a price of its own costs what is in it.
export function listPrice(list: ListForPricing | null, item: { productId: string; variantId: string | null; own: number; measure: string }, pack: Pack | null = null): Paid {
  const inside = (price: number) => (pack ? share(price, pack.size, scaleOf(item.measure)) : price)
  if (!list) return { price: inside(item.own), from: 'own' }
  const set = theirPrice(list.items, item, pack)
  if (set !== null) return { price: set, from: 'list' }
  const one = pack && theirPrice(list.items, item, null)
  if (one !== null) return { price: inside(one), from: 'list' }
  if (list.discountBps > 0) return { price: share(inside(item.own), 10_000 - list.discountBps, 10_000), from: 'discount' }
  return { price: inside(item.own), from: 'own' }
}
