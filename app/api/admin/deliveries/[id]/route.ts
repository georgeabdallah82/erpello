import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { deliveryArrived, deliveryBack, giveToDriver } from '@/lib/orders-server'
import { hasPermission } from '@/lib/permissions'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('fulfillments.manage'), { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'arrived': {
      if (body.paid && !hasPermission(actor, 'receivables.manage')) throw new Error('FORBIDDEN')
      const { delivery, invoice, again } = await deliveryArrived(actor.id, id, body)
      if (!again) { await audit(actor.id, 'delivery.arrived', 'SalesDelivery', id, { number: delivery.number, invoice: invoice.number }); await audit(actor.id, 'invoice.created', 'CustomerInvoice', invoice.id, { number: invoice.number, total: invoice.total, vatAmount: invoice.vatAmount }) }
      return reply({ id })
    }
    case 'back': {
      const delivery = await deliveryBack(actor.id, id, body.reason)
      await audit(actor.id, 'delivery.back', 'SalesDelivery', id, { number: delivery.number, reason: delivery.problem })
      return reply({ id })
    }
    case 'driver': {
      const delivery = await giveToDriver(id, body.driverId)
      await audit(actor.id, 'delivery.driver', 'SalesDelivery', id, { number: delivery.number, driver: delivery.driver?.name ?? null })
      return reply({ id })
    }
    default: throw userError('error.invalid')
  }
})
