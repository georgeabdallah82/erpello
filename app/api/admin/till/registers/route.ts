import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveRegister } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.approve'), register = await saveRegister(null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'register.created', 'PosRegister', register.id, { name: register.name, locationId: register.locationId })
  return reply({ id: register.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('pos.approve'), body = await req.json() as Record<string, unknown>, register = await saveRegister(String(body.id ?? ''), body)
  await audit(actor.id, 'register.updated', 'PosRegister', register.id, { name: register.name, locationId: register.locationId, status: register.status })
  return reply({ ok: true })
})
