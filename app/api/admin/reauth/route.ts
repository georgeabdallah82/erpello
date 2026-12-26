import { refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireStaff } from '@/lib/auth'
import { clearTries, countTry } from '@/lib/control/limits'
import { verifyPassword } from '@/lib/password'
import { setTicket } from '@/lib/session'
import { confirmOperator } from '@/lib/control/operators'
import { checkTwoStep } from '@/lib/sign-in'
import { userError } from '@/lib/user-error'

// "Confirm it's you": the password, or a code from the authenticator app. It lasts 10 minutes, for this company only.
export const POST = route(async req => {
  const user = await requireStaff()
  const { identity, company } = user.access
  const answer = String((await req.json() as { answer?: unknown }).answer ?? '').slice(0, 128)
  if (user.access.operator) { await confirmOperator(identity, answer); await audit(user.id, 'user.confirmed', 'User', user.id); return reply({ ok: true }) }
  refuseOver(await countTry(`reauth:${identity.id}`, 6, 15 * 60 * 1000))
  const looksLikeCode = /^\s*(\d[\s\d]{5,7}|[a-z0-9]{4}-?[a-z0-9]{4})\s*$/i.test(answer)
  if (!await verifyPassword(answer, identity.password_hash) && !(looksLikeCode && (await checkTwoStep(identity, answer.trim())).ok)) throw userError('reauth.wrong', 401)
  await clearTries(`reauth:${identity.id}`)
  await setTicket('reauth', identity.id, company.id)
  await audit(user.id, 'user.confirmed', 'User', user.id)
  return reply({ ok: true })
})
