import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireFeature, requirePermission } from '@/lib/auth'
import { orderCustomers, saveOrder } from '@/lib/orders-server'
import { hasPermission } from '@/lib/permissions'
import { linePrices } from '@/lib/receivables-server'
import { readUnit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// For the page of a quote or an order. ?q: customers. ?customer and ?item=product:variant for each: what they pay.
export const GET = route(async req => {
  const user = await requirePermission('orders.manage'), query = new URL(req.url).searchParams
  if (query.has('q')) return reply({ customers: await orderCustomers(query.get('q')!, '', hasPermission(user, 'receivables.view')) })
  return reply({ items: await linePrices(query.get('customer') ?? '', query.getAll('item').slice(0, 200).map(x => { const [productId, variantId] = x.split(':'); return readUnit({ productId, variantId }) })) })
})
export const POST = route(async req => {
  const actor = await requirePermission('orders.manage'), body = await req.json() as Record<string, unknown>, kind = body.kind
  if (kind !== 'QUOTE' && kind !== 'ORDER') throw userError('error.invalid')
  if (kind === 'QUOTE') requireFeature(actor, 'quotes')
  // Going over what a customer may owe is for whoever looks after what customers owe.
  const { order, again } = await saveOrder(actor.id, kind, { ...body, anyway: body.anyway === true && hasPermission(actor, 'receivables.manage') })
  if (!again) await audit(actor.id, kind === 'QUOTE' ? 'quote.created' : 'sales_order.created', 'SalesOrder', order.id, { number: order.number, total: order.total, status: order.status })
  return reply({ id: order.id })
})
