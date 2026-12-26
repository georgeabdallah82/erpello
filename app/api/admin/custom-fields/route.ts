import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { FIELD_TYPES } from '@/lib/custom-fields'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

const readName = async (raw: unknown, id = '') => {
  const name = String(raw ?? '').trim().slice(0, 80)
  if (!name) throw userError('fields.err.name')
  if (await db.metafieldDefinition.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, NOT: { id } }, select: { id: true } })) throw userError('fields.err.taken', 409, undefined, { name })
  return name
}
export const POST = route(async req => {
  const actor = await requirePermission('metafields.manage')
  const body = await req.json(), type = FIELD_TYPES.find(f => f === body.type)
  if (!type) throw userError('error.invalid')
  const name = await readName(body.name)
  const field = await db.metafieldDefinition.create({ data: { namespace: 'custom', key: crypto.randomUUID(), name, type, ownerType: 'PRODUCT' } })
  await audit(actor.id, 'field.created', 'MetafieldDefinition', field.id, { name, type })
  return reply({ id: field.id }, 201)
})
// Only the name: another type would leave values that no longer fit.
export const PATCH = route(async req => {
  const actor = await requirePermission('metafields.manage')
  const body = await req.json(), id = String(body.id ?? ''), name = await readName(body.name, id)
  if (!(await db.metafieldDefinition.updateMany({ where: { id }, data: { name } })).count) throw userError('fields.err.gone', 404)
  await audit(actor.id, 'field.updated', 'MetafieldDefinition', id, { name })
  return reply({ ok: true })
})
// Deletes the field and what was filled in for it; the page says how many products that is before asking.
export const DELETE = route(async req => {
  const actor = await requirePermission('metafields.manage')
  const id = String((await req.json()).id ?? ''), field = await db.metafieldDefinition.findUnique({ where: { id }, select: { name: true, _count: { select: { values: true } } } })
  if (!field) throw userError('fields.err.gone', 404)
  await db.metafieldDefinition.delete({ where: { id } })
  await audit(actor.id, 'field.deleted', 'MetafieldDefinition', id, { name: field.name, values: field._count.values })
  return reply({ ok: true })
})
