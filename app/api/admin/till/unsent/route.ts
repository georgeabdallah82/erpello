import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { dropLate } from '@/lib/till-server'

// A sale made offline that could not be recorded is taken off the till, with a manager's yes.
export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), dropped = await dropLate(actor, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'sale.dropped', 'Order', undefined, dropped)
  return reply({ ok: true })
})
