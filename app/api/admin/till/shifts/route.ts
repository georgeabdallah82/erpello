import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { openShift } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), { shift, again } = await openShift(actor, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'till.opened', 'PosShift', shift.id, { number: shift.number, usd: shift.openingUsd, lbp: shift.openingLbp })
  return reply({ id: shift.id }, 201)
})
