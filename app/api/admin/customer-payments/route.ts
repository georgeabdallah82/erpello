import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { receivePayment } from '@/lib/receivables-server'

export const POST = route(async req => {
  const actor = await requirePermission('receivables.manage')
  const { payment, again } = await receivePayment(actor.id, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'customer_payment.created', 'CustomerAccountEntry', payment.id, { number: payment.number, amount: -payment.amount, method: payment.method, lbp: payment.lbp, rate: payment.rate })
  return reply({ id: payment.id })
})
