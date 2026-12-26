import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { adjustStock, readUnit, setLowLevel } from '@/lib/stock'

// One item in one location: how many there are.
export const POST = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const body = await req.json() as Record<string, unknown>, unit = readUnit(body)
  const done = await adjustStock(actor.id, { unit, locationId: body.locationId, kind: body.kind, quantity: body.quantity, reason: body.reason, seen: body.seen })
  await audit(actor.id, 'stock.adjusted', 'InventoryItem', done.inventoryId, { ...unit, kind: body.kind, delta: done.delta, quantity: done.quantity, location: done.location })
  return reply({ quantity: done.quantity })
})
// From how many it counts as running low.
export const PATCH = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const body = await req.json() as Record<string, unknown>, unit = readUnit(body), done = await setLowLevel({ unit, locationId: body.locationId, level: body.level })
  await audit(actor.id, 'stock.low_level', 'InventoryItem', done.inventoryId, { ...unit, level: done.level })
  return reply({ ok: true })
})
