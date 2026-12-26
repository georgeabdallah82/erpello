import { refuseOver, reply, route } from '@/lib/api'
import { countTry } from '@/lib/control/limits'
import { OPERATOR, operatorLog, pendingOperator } from '@/lib/control/operators'
import { noteSignIn, startTwoStep, turnOnTwoStep } from '@/lib/control/people'
import { open, seal } from '@/lib/seal'
import { clearTicket, setTicket } from '@/lib/session'
import { hashBackupCode, matchTotp, newBackupCodes, newSecret, otpauthUri } from '@/lib/two-step'
import { userError } from '@/lib/user-error'

// First sign-in: 2-step login, as for a company's people (app/api/admin/login/enroll).
export const POST = route(async req => {
  const body = await req.json() as { start?: unknown; code?: unknown }
  const operator = await pendingOperator('op-enroll')
  let secret = await open('two-step', operator.id, operator.totp_secret)
  if (body.start === true) {
    if (!secret) { secret = newSecret(); await startTwoStep(operator.id, await seal('two-step', operator.id, secret), OPERATOR) }
    return reply({ secret, uri: otpauthUri('Erpello admin', operator.email, secret) })
  }
  refuseOver(await countTry(`op-enroll:${operator.id}`, 10, 15 * 60 * 1000))
  if (!secret) throw userError('login.expired', 401, 'RESTART')
  const step = await matchTotp(secret, String(body.code ?? '').trim().slice(0, 40), Date.now(), null)
  if (step == null) throw userError('login.code.wrong', 401)
  const backupCodes = newBackupCodes()
  if (!await turnOnTwoStep(operator.id, step, await Promise.all(backupCodes.map(hashBackupCode)), OPERATOR)) throw userError('login.expired', 401, 'RESTART')
  await noteSignIn(operator.id, OPERATOR)
  await operatorLog(operator.id, 'signed_in', null, { enrolled: true })
  await clearTicket('op-two-step', 'op-enroll', 'op-reauth')
  await setTicket('op-session', operator.id)
  return reply({ ok: true, backupCodes })
})
