import { refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { runAsCompany } from '@/lib/company/current'
import { activeCompany } from '@/lib/control/companies'
import { clearTries, countTry } from '@/lib/control/limits'
import { identityByEmail, joinAsKnown, joinAsNew, readLink, resetPassword } from '@/lib/control/people'
import { hashPassword, verifyPassword } from '@/lib/password'
import { passwordProblem } from '@/lib/password-policy'
import { ITS_PEOPLE } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { clientIp } from '@/lib/request-ip'
import { userError } from '@/lib/user-error'

// A one-use link: join a company, or set a new password. It never signs anyone in; they sign in next, with the code
// from their phone.
export const POST = route(async req => {
  const body = await req.json() as { token?: unknown; password?: unknown }
  refuseOver(await countTry(`join:ip:${clientIp(req.headers)}`, 30, 15 * 60 * 1000))
  const token = String(body.token ?? ''), password = String(body.password ?? '').slice(0, 200)
  const link = await readLink(token)
  if (!link) throw userError('join.dead.title', 410)
  const company = await activeCompany(link.company_id)
  if (!company) throw userError('join.dead.title', 410)
  await runAsCompany(company, async () => {
    // Someone turned off after the link was made can't use it.
    const user = await db.user.findFirst({ where: { id: link.user_id, isActive: true, ...ITS_PEOPLE }, select: { id: true } })
    if (!user) throw userError('join.dead.title', 410)
    if (link.kind === 'join' && link.known) {
      // Counted with the sign-in tries, so a link is not a way around that limit.
      refuseOver(await countTry(`login:email:${link.email}`, 8, 15 * 60 * 1000))
      const identity = await identityByEmail(link.email)
      if (!await verifyPassword(password, identity?.password_hash) || !identity?.is_active) throw userError('password.wrong', 401)
      await clearTries(`login:email:${link.email}`)
      if (!await joinAsKnown(token, identity.id)) throw userError('join.dead.title', 410)
    } else {
      const weak = passwordProblem(password, link.email)
      if (weak) throw userError(weak)
      const hash = await hashPassword(password)
      if (!await (link.kind === 'join' ? joinAsNew(token, hash) : resetPassword(token, hash))) throw userError('join.dead.title', 410)
    }
    await audit(user.id, link.kind === 'join' ? 'user.joined' : 'user.password_reset', 'User', user.id)
  })
  return reply({ ok: true })
})
