import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { voidEntry } from '@/lib/receivables-server'

type Params = { params: Promise<{ id: string }> }
// The only change a payment or a write-off takes is being voided.
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('receivables.manage')
  await assertRecentSignIn(actor)
  const { id } = await params, { reason } = await req.json() as { reason?: unknown }, entry = await voidEntry(actor.id, id, reason)
  await audit(actor.id, entry.type === 'PAYMENT' ? 'customer_payment.voided' : 'write_off.voided', 'CustomerAccountEntry', id, { number: entry.number, amount: -entry.amount, reason: entry.voidReason })
  return reply({ ok: true })
})
