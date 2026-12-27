import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { linePrices } from '@/lib/receivables-server'
import { readUnit } from '@/lib/stock'
import { tillItems, tillNow } from '@/lib/till-server'
import { userError } from '@/lib/user-error'

// Items to sell in the cashier's own open till, with what ?customer pays: ?q, a word or a barcode, or nothing for what sells most, in one ?category; or ?item=product:variant for
// each item of a sale whose prices should be looked at again.
export const GET = route(async req => {
  const user = await requirePermission('pos.sell'), query = new URL(req.url).searchParams, customer = query.get('customer') ?? '', again = query.getAll('item')
  if (again.length) return reply({ items: await linePrices(customer, again.slice(0, 200).map(x => { const [productId, variantId] = x.split(':'); return readUnit({ productId, variantId }) })) })
  const { shift } = await tillNow(user.id)
  if (!shift) throw userError('till.err.closed', 409, 'NO_SHIFT')
  return reply({ items: await tillItems(query.get('q'), customer, shift.register.locationId, query.get('category') ?? '') })
})
