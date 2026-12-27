import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { sendDelivery } from '@/lib/orders-server'
import { hasPermission } from '@/lib/permissions'

// Goods of an order leave. Taking money for them, or going over what the customer may owe, is for who may do that.
export const POST = route(async req => {
  const actor = await requirePermission('fulfillments.manage'), body = await req.json() as Record<string, unknown>, money = hasPermission(actor, 'receivables.manage')
  if (body.paid && !money) throw new Error('FORBIDDEN')
  const { delivery, invoice, again } = await sendDelivery(actor.id, { ...body, anyway: body.anyway === true && money })
  if (!again) {
    await audit(actor.id, 'delivery.sent', 'SalesDelivery', delivery.id, { number: delivery.number, orderId: delivery.orderId })
    if (invoice) { await audit(actor.id, 'delivery.arrived', 'SalesDelivery', delivery.id, { number: delivery.number, invoice: invoice.number }); await audit(actor.id, 'invoice.created', 'CustomerInvoice', invoice.id, { number: invoice.number, total: invoice.total, vatAmount: invoice.vatAmount }) }
  }
  return reply({ id: delivery.id })
})
