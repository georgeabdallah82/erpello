import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { createSupplier, deleteSupplier, readSupplier, updateSupplier } from '@/lib/suppliers'

export const POST = route(async req => {
  const actor = await requirePermission('purchaseOrders.manage')
  const supplier = await createSupplier(readSupplier(await req.json()))
  await audit(actor.id, 'supplier.created', 'Supplier', supplier.id, { name: supplier.name })
  return reply({ id: supplier.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('purchaseOrders.manage')
  const body = await req.json() as Record<string, unknown>, supplier = await updateSupplier(String(body.id ?? ''), readSupplier(body))
  await audit(actor.id, 'supplier.updated', 'Supplier', supplier.id, { name: supplier.name, active: supplier.active })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('purchaseOrders.manage')
  const id = String((await req.json()).id ?? ''), { name } = await deleteSupplier(id)
  await audit(actor.id, 'supplier.deleted', 'Supplier', id, { name })
  return reply({ ok: true })
})
