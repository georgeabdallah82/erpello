import { reply, route } from '@/lib/api'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { onShelf } from '@/lib/serials-server'

// The serial numbers of an item on a location's shelf, to choose from while selling, sending or moving it.
export const GET = route(async req => {
  const user = await requireStaff(), query = new URL(req.url).searchParams
  if (!(['inventory.view', 'transfers.manage', 'receivables.manage', 'fulfillments.manage', 'payables.manage', 'pos.sell'] as const).some(p => hasPermission(user, p))) throw new Error('FORBIDDEN')
  return reply({ codes: await onShelf({ productId: query.get('product') ?? '', variantId: query.get('variant') || null, locationId: query.get('location') ?? '' }) })
})
