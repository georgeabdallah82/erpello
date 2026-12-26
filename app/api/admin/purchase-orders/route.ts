import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveOrder } from '@/lib/purchase-orders'
import { draftOrders, suggestion } from '@/lib/reorder'
import { readUnit } from '@/lib/stock'

// What to suggest as the cost of an item, and the packs it comes in (?productId, ?variantId, ?supplierId).
export const GET = route(async req => {
  await requirePermission('purchaseOrders.manage')
  const query = Object.fromEntries(new URL(req.url).searchParams)
  return reply(await suggestion(readUnit(query), query.supplierId))
})
// { action: 'reorder', lines } makes one draft for each supplier; anything else is one new draft.
export const POST = route(async req => {
  const actor = await requirePermission('purchaseOrders.manage')
  const body = await req.json() as Record<string, unknown>
  if (body.action === 'reorder') {
    const orders = await draftOrders(actor.id, body.lines)
    for (const o of orders) await audit(actor.id, 'purchase_order.created', 'PurchaseOrder', o.id, { number: o.number, from: 'reorder', items: o.items })
    return reply({ orders }, 201)
  }
  const order = await saveOrder(actor.id, null, body)
  await audit(actor.id, 'purchase_order.created', 'PurchaseOrder', order.id, { number: order.number, totalCost: order.totalCost })
  return reply({ id: order.id }, 201)
})
