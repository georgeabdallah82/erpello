import { refuseOver, reply, route } from '@/lib/api'
import { clearTries, countTry } from '@/lib/control/limits'
import { pendingIdentity } from '@/lib/pending'
import { checkTwoStep, finishSignIn } from '@/lib/sign-in'
import { userError } from '@/lib/user-error'

// Sign-in, step 2: the code from the authenticator app, or a backup code.
export const POST = route(async req => {
  const body = await req.json() as { code?: unknown }
  const identity = await pendingIdentity('two-step')
  refuseOver(await countTry(`code:${identity.id}`, 6, 15 * 60 * 1000))
  const result = await checkTwoStep(identity, String(body.code ?? '').trim().slice(0, 40))
  if (!result.ok) throw userError(result.used ? 'login.code.used' : 'login.code.wrong', 401)
  await clearTries(`code:${identity.id}`)
  return reply(await finishSignIn(identity.id, { backupLeft: result.backupLeft }))
})
