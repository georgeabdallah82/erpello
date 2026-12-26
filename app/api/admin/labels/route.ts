import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { giveBarcodes, labelItems } from '@/lib/barcodes'
import { userError } from '@/lib/user-error'

// Items to print labels for: one, everything in stock in a location, or everything without a barcode.
export const GET = route(async req => {
  await requirePermission('inventory.view')
  const q = new URL(req.url).searchParams, product = q.get('product'), location = q.get('location')
  if (product) return reply(await labelItems({ item: { productId: product, variantId: q.get('variant') || null } }))
  if (q.has('missing')) return reply(await labelItems({ missing: true }))
  if (location) return reply(await labelItems({ locationId: location }))
  throw userError('error.invalid')
})
// Gives a barcode to each item that has none.
export const POST = route(async req => {
  const actor = await requirePermission('products.manage')
  const given = await giveBarcodes((await req.json() as Record<string, unknown>).items)
  if (given.length) await audit(actor.id, 'products.barcodes', 'Product', undefined, { count: given.length, codes: given.slice(0, 200) })
  return reply({ given })
})
