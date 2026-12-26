import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { createLink, membersOf } from '@/lib/control/people'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// A new one-use link for a person: to join (they haven't yet), or to set a new password.
export const POST = route(async req => {
  const actor = await requirePermission('users.manage')
  await assertRecentSignIn(actor)
  const body = await req.json() as { id?: unknown; kind?: unknown; twoStep?: unknown }
  const target = await db.user.findFirst({ where: { id: String(body.id ?? ''), role: { not: 'CUSTOMER' } } })
  if (!target) throw userError('users.notFound', 404)
  if (!target.isActive) throw userError('users.off', 409)
  if (target.role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN') throw userError('users.ownerOnly', 403)
  const company = actor.access.company.id
  const member = (await membersOf(company)).find(m => m.user_id === target.id)
  const kind = body.kind === 'reset' ? 'reset' : 'join'
  if (kind === 'join' && member) throw userError('users.joined', 409)
  if (kind === 'reset' && !member) throw userError('users.notJoined', 409)
  // Resetting someone who also works elsewhere would open the other company too.
  if (kind === 'reset' && member!.companies > 1) throw userError('users.elsewhere', 409)
  const token = await createLink({ kind, companyId: company, userId: target.id, email: target.email, identityId: member?.identity_id, clearsTwoStep: kind === 'reset' && body.twoStep === true })
  await audit(actor.id, kind === 'join' ? 'user.join_link' : 'user.reset_link', 'User', target.id, kind === 'reset' ? { twoStep: body.twoStep === true } : undefined)
  return reply({ kind, name: target.name, path: `/join/${token}` }, 201)
})
