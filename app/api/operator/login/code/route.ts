import { refuseOver, reply, route } from '@/lib/api'
import { clearTries, countTry } from '@/lib/control/limits'
import { OPERATOR, operatorLog, pendingOperator } from '@/lib/control/operators'
import { noteSignIn } from '@/lib/control/people'
import { clearTicket, setTicket } from '@/lib/session'
import { checkTwoStep } from '@/lib/sign-in'
import { userError } from '@/lib/user-error'

export const POST = route(async req => {
  const body = await req.json() as { code?: unknown }
  const operator = await pendingOperator('op-two-step')
  refuseOver(await countTry(`op-code:${operator.id}`, 5, 15 * 60 * 1000))
  const result = await checkTwoStep(operator, String(body.code ?? '').trim().slice(0, 40), OPERATOR)
  if (!result.ok) throw userError(result.used ? 'login.code.used' : 'login.code.wrong', 401)
  await clearTries(`op-code:${operator.id}`)
  await noteSignIn(operator.id, OPERATOR)
  await operatorLog(operator.id, 'signed_in', null, result.backupLeft === null ? {} : { backupLeft: result.backupLeft })
  await clearTicket('op-two-step', 'op-enroll', 'op-reauth', 'op-company')
  await setTicket('op-session', operator.id)
  return reply({ ok: true })
})
