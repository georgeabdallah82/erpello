import { refuseOver, reply, route } from '@/lib/api'
import { countTry } from '@/lib/control/limits'
import { startTwoStep, turnOnTwoStep } from '@/lib/control/people'
import { pendingIdentity } from '@/lib/pending'
import { open, seal } from '@/lib/seal'
import { finishSignIn } from '@/lib/sign-in'
import { hashBackupCode, matchTotp, newBackupCodes, newSecret, otpauthUri } from '@/lib/two-step'
import { userError } from '@/lib/user-error'

// First sign-in: set up 2-step login. { start: true } makes the key, or returns the one already made, so a refresh is
// harmless. { code } is the first code from the app; only then is it on and the session started.
export const POST = route(async req => {
  const body = await req.json() as { start?: unknown; code?: unknown }
  const identity = await pendingIdentity('enroll')
  let secret = await open('two-step', identity.id, identity.totp_secret)
  if (body.start === true) {
    if (!secret) { secret = newSecret(); await startTwoStep(identity.id, await seal('two-step', identity.id, secret)) }
    return reply({ secret, uri: otpauthUri('Erpello', identity.email, secret) })
  }
  refuseOver(await countTry(`enroll:${identity.id}`, 10, 15 * 60 * 1000))
  if (!secret) throw userError('login.expired', 401, 'RESTART')
  const step = await matchTotp(secret, String(body.code ?? '').trim().slice(0, 40), Date.now(), null)
  if (step == null) throw userError('login.code.wrong', 401)
  const backupCodes = newBackupCodes()
  if (!await turnOnTwoStep(identity.id, step, await Promise.all(backupCodes.map(hashBackupCode)))) throw userError('login.expired', 401, 'RESTART')
  return reply({ ...await finishSignIn(identity.id, { enrolled: true }), backupCodes })
})
