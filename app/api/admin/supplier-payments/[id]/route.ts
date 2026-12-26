import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { voidPayment } from '@/lib/payables-server'

type Params = { params: Promise<{ id: string }> }
// The only change a payment takes is being voided.
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('payables.manage')
  await assertRecentSignIn(actor)
  const { id } = await params, { reason } = await req.json() as { reason?: unknown }
  const payment = await voidPayment(actor.id, id, reason)
  await audit(actor.id, 'supplier_payment.voided', 'SupplierPayment', id, { number: payment.number, amount: payment.amount, reason: payment.voidReason })
  return reply({ ok: true })
})
