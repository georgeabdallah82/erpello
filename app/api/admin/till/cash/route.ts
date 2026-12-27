import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { moveCash } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), { movement: m, again } = await moveCash(actor, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'till.cash', 'PosCashMovement', m.id, { type: m.type, currency: m.currency, amount: m.amount, reason: m.reason, approvedById: m.approvedById })
  return reply({ id: m.id })
})
