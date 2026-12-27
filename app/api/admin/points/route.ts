import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { changePoints, savePointRules } from '@/lib/points-server'

// How points work at the till.
export const PATCH = route(async req => {
  const actor = await requirePermission('loyalty.manage'), rules = await savePointRules(await req.json() as Record<string, unknown>)
  await audit(actor.id, 'points.rules', 'CompanyProfile', '1', rules)
  return reply({ ok: true })
})
// Points given to a customer, or taken from one, by hand.
export const POST = route(async req => {
  const actor = await requirePermission('loyalty.manage'), { entry, customer, again } = await changePoints(actor.id, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'points.changed', 'Customer', customer.id, { name: customer.name, points: entry.points, reason: entry.reason })
  return reply({ ok: true }, 201)
})
