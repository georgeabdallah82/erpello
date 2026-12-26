import { refuseOver, reply, route } from '@/lib/api'
import { clearTries, countTry } from '@/lib/control/limits'
import { operatorByEmail } from '@/lib/control/operators'
import { normalEmail } from '@/lib/control/people'
import { verifyPassword } from '@/lib/password'
import { clientIp } from '@/lib/request-ip'
import { clearTicket, setTicket } from '@/lib/session'
import { userError } from '@/lib/user-error'

const WINDOW = 15 * 60 * 1000

// The same two steps as a company's sign-in (app/api/admin/login), with the operator's own accounts and stricter limits.
export const POST = route(async req => {
  const body = await req.json() as { email?: unknown; password?: unknown }
  const email = normalEmail(body.email), password = String(body.password ?? '')
  if (!email || !password || password.length > 128) throw userError('login.wrong', 401)
  refuseOver(await countTry(`op-login:ip:${clientIp(req.headers)}`, 10, WINDOW))
  refuseOver(await countTry(`op-login:email:${email}`, 5, WINDOW))
  const operator = await operatorByEmail(email)
  if (!await verifyPassword(password, operator?.password_hash) || !operator?.is_active) throw userError('login.wrong', 401)
  await clearTries(`op-login:email:${email}`)
  const enroll = !operator.totp_enabled_at
  await clearTicket(enroll ? 'op-two-step' : 'op-enroll')
  await setTicket(enroll ? 'op-enroll' : 'op-two-step', operator.id)
  return reply({ next: enroll ? 'enroll' : 'code' })
})
