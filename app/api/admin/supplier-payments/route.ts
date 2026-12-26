import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { recordPayment } from '@/lib/payables-server'

export const POST = route(async req => {
  const actor = await requirePermission('payables.manage')
  const { payment, again } = await recordPayment(actor.id, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'supplier_payment.created', 'SupplierPayment', payment.id, { number: payment.number, amount: payment.amount, method: payment.method })
  return reply({ number: payment.number })
})
