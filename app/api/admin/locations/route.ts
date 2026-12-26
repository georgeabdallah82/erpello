import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { createLocation, deleteLocation, readLocation, updateLocation } from '@/lib/locations'

export const POST = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const location = await createLocation(readLocation(await req.json()))
  await audit(actor.id, 'location.created', 'StoreLocation', location.id, { name: location.name })
  return reply({ id: location.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const body = await req.json() as Record<string, unknown>, location = await updateLocation(String(body.id ?? ''), readLocation(body))
  await audit(actor.id, 'location.updated', 'StoreLocation', location.id, { name: location.name, status: location.status, usual: location.isDefault })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const id = String((await req.json()).id ?? ''), { name } = await deleteLocation(id)
  await audit(actor.id, 'location.deleted', 'StoreLocation', id, { name })
  return reply({ ok: true })
})
