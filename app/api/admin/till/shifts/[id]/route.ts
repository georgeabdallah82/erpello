import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { closeShift } from '@/lib/till-server'

// Closes a till with what was counted in it.
export const PATCH = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requirePermission('pos.sell'), shift = await closeShift(actor, (await params).id, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'till.closed', 'PosShift', shift.id, { number: shift.number, countedUsd: shift.countedUsd, countedLbp: shift.countedLbp, expectedUsd: shift.expectedUsd, expectedLbp: shift.expectedLbp, difference: shift.difference, approvedById: shift.closeApprovedById })
  return reply({ difference: shift.difference })
})
