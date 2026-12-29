import { reply, route } from '@/lib/api'
import { requireStaff } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { findItems } from '@/lib/stock-list'

// Items by name, SKU or a scanned barcode, for a transfer, a purchase order, a stock take, a batch, a label, a price list, an order or an invoice.
export const GET = route(async req => {
  const user = await requireStaff(), query = new URL(req.url).searchParams
  if (!hasPermission(user, 'inventory.view') && !hasPermission(user, 'transfers.manage') && !hasPermission(user, 'purchaseOrders.manage') && !hasPermission(user, 'priceLists.view') && !hasPermission(user, 'receivables.manage') && !hasPermission(user, 'orders.manage') && !hasPermission(user, 'pos.sell') && !hasPermission(user, 'pos.approve')) throw new Error('FORBIDDEN')
  return reply({ items: await findItems(query.get('q'), query.get('location'), query.has('all')) })
})
