import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { saveGateway } from '@/lib/gateway-server'
import { settleWaiting } from '@/lib/online-payments'

// Where customers' card payments go. Whoever changes it proves it is them: this is the company's money.
export const PATCH = route(async req => {
  const actor = await requirePermission('settings.manage'), body = await req.json() as Record<string, unknown>
  await assertRecentSignIn(actor)
  // Only the account a payment was made with can say what became of it, so it is asked before it is changed.
  await settleWaiting(20).catch(() => undefined)
  const { merchantId, merchantName, active, newPassword, newSecret } = await saveGateway(body)
  await audit(actor.id, 'online.settings', 'PaymentGateway', '1', { merchantId, merchantName, active, newPassword, newSecret })
  return reply({ ok: true })
})
