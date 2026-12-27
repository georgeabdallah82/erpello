import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { payAtTill } from '@/lib/till-server'

// A customer pays what they owe, or a deposit, into the cashier's open drawer.
export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), { payment, again } = await payAtTill(actor, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'customer_payment.created', 'CustomerAccountEntry', payment.id, { number: payment.number, amount: -payment.amount, method: payment.method, lbp: payment.lbp, rate: payment.rate, shiftId: payment.shiftId })
  return reply({ id: payment.id, number: payment.number })
})
