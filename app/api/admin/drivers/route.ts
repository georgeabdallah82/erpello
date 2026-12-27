import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveDriver } from '@/lib/orders-server'

export const POST = route(async req => {
  const actor = await requirePermission('fulfillments.manage'), driver = await saveDriver(null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'driver.saved', 'Driver', driver.id, { name: driver.name })
  return reply({ id: driver.id })
})
