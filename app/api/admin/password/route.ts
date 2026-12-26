import { refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireOwnAccount } from '@/lib/auth'
import { clearTries, countTry } from '@/lib/control/limits'
import { changePassword } from '@/lib/control/people'
import { hashPassword, verifyPassword } from '@/lib/password'
import { passwordProblem } from '@/lib/password-policy'
import { setTicket } from '@/lib/session'
import { userError } from '@/lib/user-error'

// Your own password. Every other device is signed out; this one keeps a fresh session.
export const POST = route(async req => {
  const user = await requireOwnAccount()
  const { identity, company } = user.access
  const body = await req.json() as { current?: unknown; password?: unknown }
  refuseOver(await countTry(`reauth:${identity.id}`, 6, 15 * 60 * 1000))
  if (!await verifyPassword(String(body.current ?? '').slice(0, 128), identity.password_hash)) throw userError('password.wrong', 401)
  await clearTries(`reauth:${identity.id}`)
  const password = String(body.password ?? '').slice(0, 200), weak = passwordProblem(password, identity.email)
  if (weak) throw userError(weak)
  await changePassword(identity.id, await hashPassword(password))
  await setTicket('session', identity.id, company.id)
  await audit(user.id, 'user.password_changed', 'User', user.id)
  return reply({ ok: true })
})
