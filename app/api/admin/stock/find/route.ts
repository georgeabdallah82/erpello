import { reply, route } from '@/lib/api'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { findItems } from '@/lib/stock-list'

// Items by name, SKU or a scanned barcode, for a transfer, a stock take, a batch or a label.
export const GET = route(async req => {
  const user = await requireStaff(), query = new URL(req.url).searchParams
  if (!hasPermission(user, 'inventory.view') && !hasPermission(user, 'transfers.manage')) throw new Error('FORBIDDEN')
  return reply({ items: await findItems(query.get('q'), query.get('location'), query.has('all')) })
})
