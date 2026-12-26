import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireOwnAccount } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

export const PATCH = route(async req => {
  const user = await requireOwnAccount()
  const body = await req.json() as Record<string, unknown>
  const name = String(body.name ?? '').trim().slice(0, 120)
  if (!name) throw userError('users.nameRequired')
  await db.user.update({ where: { id: user.id }, data: { name, phone: String(body.phone ?? '').trim().slice(0, 40) || null } })
  await audit(user.id, 'user.profile_updated', 'User', user.id)
  return reply({ ok: true })
})
