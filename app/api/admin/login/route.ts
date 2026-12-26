import { refuseOver, reply, route } from '@/lib/api'
import { clearTries, countTry } from '@/lib/control/limits'
import { identityByEmail, normalEmail } from '@/lib/control/people'
import { verifyPassword } from '@/lib/password'
import { clientIp } from '@/lib/request-ip'
import { clearTicket, setTicket } from '@/lib/session'
import { userError } from '@/lib/user-error'

const WINDOW = 15 * 60 * 1000

// Sign-in, step 1: email and password. No session yet: next is the code from their phone, or setting that up.
export const POST = route(async req => {
  const body = await req.json() as { email?: unknown; password?: unknown }
  const email = normalEmail(body.email), password = String(body.password ?? '')
  if (!email || !password || password.length > 128) throw userError('login.wrong', 401)
  refuseOver(await countTry(`login:ip:${clientIp(req.headers)}`, 15, WINDOW))
  refuseOver(await countTry(`login:email:${email}`, 8, WINDOW))
  const identity = await identityByEmail(email)
  if (!await verifyPassword(password, identity?.password_hash) || !identity?.is_active) throw userError('login.wrong', 401)
  await clearTries(`login:email:${email}`)
  const next = identity.totp_enabled_at ? 'two-step' : 'enroll'
  await clearTicket(next === 'enroll' ? 'two-step' : 'enroll')
  await setTicket(next, identity.id)
  return reply({ next: next === 'enroll' ? 'enroll' : 'code' })
})
