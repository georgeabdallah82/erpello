import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { isUniqueConflict } from '@/lib/error-classify'
import { cleanPermissions } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

function details(body: Record<string, unknown>) {
  const name = String(body.name ?? '').trim().slice(0, 60)
  if (!name) throw userError('roles.nameRequired')
  return { name, description: String(body.description ?? '').trim().slice(0, 200), permissions: cleanPermissions(body.permissions) }
}
const named = async <T>(work: Promise<T>) => { try { return await work } catch (e) { if (isUniqueConflict(e)) throw userError('roles.nameTaken', 409); throw e } }

export const POST = route(async req => {
  const actor = await requirePermission('users.manage')
  await assertRecentSignIn(actor)
  const role = await named(Promise.resolve(db.staffRole.create({ data: details(await req.json()) })))
  await audit(actor.id, 'role.created', 'StaffRole', role.id, { name: role.name, permissions: role.permissions })
  return reply({ id: role.id }, 201)
})

// People on the role get the new permissions at their next click: permissions are read on every request.
export const PATCH = route(async req => {
  const actor = await requirePermission('users.manage')
  await assertRecentSignIn(actor)
  const body = await req.json() as Record<string, unknown>
  const before = await db.staffRole.findUnique({ where: { id: String(body.id ?? '') } })
  if (!before) throw userError('roles.notFound', 404)
  const role = await named(Promise.resolve(db.staffRole.update({ where: { id: before.id }, data: details(body) })))
  await audit(actor.id, 'role.updated', 'StaffRole', role.id, { name: role.name, from: before.permissions, to: role.permissions })
  return reply({ ok: true })
})

export const DELETE = route(async req => {
  const actor = await requirePermission('users.manage')
  await assertRecentSignIn(actor)
  const body = await req.json() as Record<string, unknown>
  const role = await db.staffRole.findUnique({ where: { id: String(body.id ?? '') }, include: { _count: { select: { users: true } } } })
  if (!role) throw userError('roles.notFound', 404)
  // The database refuses it too, if someone is given the role at this very moment.
  if (role._count.users) throw userError('roles.inUse', 409)
  await db.staffRole.delete({ where: { id: role.id } })
  await audit(actor.id, 'role.deleted', 'StaffRole', role.id, { name: role.name })
  return reply({ ok: true })
})
