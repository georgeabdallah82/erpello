import { refuseOver, reply, route } from '@/lib/api'
import { clearTries, countTry } from '@/lib/control/limits'
import { OPERATOR, operatorLog, requireOperator } from '@/lib/control/operators'
import { verifyPassword } from '@/lib/password'
import { setTicket } from '@/lib/session'
import { checkTwoStep } from '@/lib/sign-in'
import { userError } from '@/lib/user-error'

// "Confirm it's you", for the operator. It lasts 10 minutes.
export const POST = route(async req => {
  const operator = await requireOperator()
  const answer = String((await req.json() as { answer?: unknown }).answer ?? '').slice(0, 128)
  refuseOver(await countTry(`op-reauth:${operator.id}`, 6, 15 * 60 * 1000))
  const looksLikeCode = /^\s*(\d[\s\d]{5,7}|[a-z0-9]{4}-?[a-z0-9]{4})\s*$/i.test(answer)
  if (!await verifyPassword(answer, operator.password_hash) && !(looksLikeCode && (await checkTwoStep(operator, answer.trim(), OPERATOR)).ok)) throw userError('reauth.wrong', 401)
  await clearTries(`op-reauth:${operator.id}`)
  await setTicket('op-reauth', operator.id)
  await operatorLog(operator.id, 'confirmed')
  return reply({ ok: true })
})
