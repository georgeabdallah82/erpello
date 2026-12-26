import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { cancelOrder, finishOrder, placeOrder, receiveOrder, reopenOrder, saveOrder } from '@/lib/purchase-orders'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('purchaseOrders.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  const done = async (action: string, order: { number: string; updatedAt: Date }, more = {}) => { await audit(actor.id, `purchase_order.${action}`, 'PurchaseOrder', id, { number: order.number, ...more }); return reply({ updatedAt: order.updatedAt.toISOString() }) }
  switch (body.action) {
    case 'save': { const order = await saveOrder(actor.id, id, body); return done('updated', order, { totalCost: order.totalCost, vatBps: order.vatBps }) }
    case 'place': { const order = await placeOrder(id, body.seen); return done('placed', order, { totalCost: order.totalCost }) }
    case 'reopen': return done('reopened', await reopenOrder(id, body.seen))
    case 'cancel': return done('cancelled', await cancelOrder(id, body.seen))
    case 'finish': { const { order, missing } = await finishOrder(id, body.seen); return done('finished', order, { missing }) }
    case 'receive': { const { order, receipt, bill } = await receiveOrder(actor.id, id, body); return done('received', order, { delivery: receipt.number, goodsTotal: receipt.goodsTotal, vatAmount: receipt.vatAmount, bill: bill?.number }) }
    default: throw userError('error.invalid')
  }
})
