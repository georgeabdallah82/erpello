import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { savePin } from '@/lib/till-server'

// A manager's own PIN, to allow things on a cashier's screen.
export const POST = route(async req => {
  const actor = await requirePermission('pos.approve')
  await assertRecentSignIn(actor)
  await savePin(actor.id, (await req.json() as { pin?: unknown }).pin)
  await audit(actor.id, 'till.pin', 'User', actor.id, {})
  return reply({ ok: true })
})
