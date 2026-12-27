import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveDriver } from '@/lib/orders-server'

export const PATCH = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requirePermission('fulfillments.manage'), driver = await saveDriver((await params).id, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'driver.saved', 'Driver', driver.id, { name: driver.name, active: driver.active })
  return reply({ id: driver.id })
})
