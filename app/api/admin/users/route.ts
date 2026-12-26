import type { Role } from '@prisma/client'
import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, isAdmin, requirePermission } from '@/lib/auth'
import { createLink, dropLinks, normalEmail, setMemberActive, validEmail } from '@/lib/control/people'
import { ITS_PEOPLE } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

const BUILT_IN: Role[] = ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'SUPPORT', 'EDITOR']
// "custom:<id>" is one of the company's own roles. The person then keeps SUPPORT as their built-in role, which grants
// nothing while staffRoleId is set.
async function roleChoice(value: unknown): Promise<{ role: Role; staffRoleId: string | null }> {
  const v = String(value ?? '')
  if (v.startsWith('custom:')) {
    const role = await db.staffRole.findUnique({ where: { id: v.slice(7) }, select: { id: true } })
    if (role) return { role: 'SUPPORT', staffRoleId: role.id }
  } else if (BUILT_IN.includes(v as Role)) return { role: v as Role, staffRoleId: null }
  throw userError('users.roleInvalid')
}

// Add a person. They get in only through the one-use link in the answer, where they choose their own password.
export const POST = route(async req => {
  const actor = await requirePermission('users.manage')
  await assertRecentSignIn(actor)
  const body = await req.json() as Record<string, unknown>
  const name = String(body.name ?? '').trim().slice(0, 120), email = normalEmail(body.email)
  if (!name) throw userError('users.nameRequired')
  if (!validEmail(email)) throw userError('users.emailInvalid')
  const choice = await roleChoice(body.role)
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw userError('users.emailTaken', 409)
  const user = await db.user.create({ data: { name, email, phone: String(body.phone ?? '').trim().slice(0, 40) || null, ...choice }, select: { id: true, name: true } })
  const token = await createLink({ kind: 'join', companyId: actor.access.company.id, userId: user.id, email })
  await audit(actor.id, 'user.created', 'User', user.id, choice)
  return reply({ kind: 'join', name: user.name, path: `/join/${token}` }, 201)
})

// Change a person's role, name or phone, or turn them off or on. People are never deleted: their past work names them.
export const PATCH = route(async req => {
  const actor = await requirePermission('users.manage')
  const body = await req.json() as Record<string, unknown>
  const id = String(body.id ?? '')
  const target = id ? await db.user.findFirst({ where: { id, ...ITS_PEOPLE } }) : null
  if (!target) throw userError('users.notFound', 404)
  const choice = body.role === undefined ? null : await roleChoice(body.role)
  const roleChanged = !!choice && (choice.role !== target.role || choice.staffRoleId !== target.staffRoleId)
  const active = typeof body.isActive === 'boolean' && body.isActive !== target.isActive ? body.isActive : null
  if (actor.id === target.id && (roleChanged || active !== null)) throw userError('users.self')
  if (!isAdmin(actor) && (target.role === 'SUPER_ADMIN' || choice?.role === 'SUPER_ADMIN')) throw userError('users.ownerOnly', 403)
  if (roleChanged || active !== null) await assertRecentSignIn(actor)
  const name = body.name === undefined ? target.name : String(body.name).trim().slice(0, 120)
  if (!name) throw userError('users.nameRequired')
  const company = actor.access.company.id
  // Turning off closes the door in the control database first, so a failure in between leaves them out, not in.
  if (active === false) { await setMemberActive(company, target.id, false); await dropLinks(company, target.id) }
  await db.user.update({ where: { id: target.id }, data: {
    name, ...(body.phone === undefined ? {} : { phone: String(body.phone ?? '').trim().slice(0, 40) || null }),
    ...(roleChanged ? choice : {}), ...(active === null ? {} : { isActive: active }), ...(roleChanged || active === false ? { sessionsRevokedAt: new Date() } : {}),
  } })
  if (active === true) await setMemberActive(company, target.id, true)
  await audit(actor.id, active === null ? roleChanged ? 'user.role_changed' : 'user.updated' : active ? 'user.turned_on' : 'user.turned_off', 'User', target.id, roleChanged ? { from: { role: target.role, staffRoleId: target.staffRoleId }, to: choice } : undefined)
  return reply({ ok: true })
})
