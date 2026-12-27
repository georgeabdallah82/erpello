import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { addSerials, deleteSerial, removeSerial } from '@/lib/serials-server'
import { readItem } from '@/lib/stock'

// Writes down the numbers of pieces that are on a shelf already.
export const POST = route(async req => {
  const actor = await requirePermission('inventory.manage'), body = await req.json() as Record<string, unknown>, unit = readItem(body)
  const done = await addSerials(actor.id, { unit, locationId: body.locationId, codes: body.codes })
  await audit(actor.id, 'serial.added', 'Product', unit.productId, { number: done.name, count: done.count, variantId: unit.variantId })
  return reply(done)
})
// Lost or broken: the number leaves its shelf, with the piece when `stock` says so.
export const PATCH = route(async req => {
  const actor = await requirePermission('inventory.manage'), body = await req.json() as Record<string, unknown>, id = String(body.id ?? '')
  const done = await removeSerial(actor.id, id, { reason: body.reason, stock: body.stock })
  await audit(actor.id, 'serial.taken_off', 'SerialNumber', id, { number: done.code, reason: body.reason, stock: done.stock })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('inventory.manage'), id = String((await req.json() as Record<string, unknown>).id ?? '')
  const gone = await deleteSerial(id)
  await audit(actor.id, 'serial.deleted', 'Product', gone.productId, { number: gone.code })
  return reply({ ok: true })
})
