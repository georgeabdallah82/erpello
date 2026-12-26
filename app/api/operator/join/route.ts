import { refuseOver, reply, route } from '@/lib/api'
import { countTry } from '@/lib/control/limits'
import { operatorLog, readOperatorLink, useOperatorLink } from '@/lib/control/operators'
import { hashPassword } from '@/lib/password'
import { passwordProblem } from '@/lib/password-policy'
import { clientIp } from '@/lib/request-ip'
import { userError } from '@/lib/user-error'

// The one-use link from Actions > Companies: chooses the operator's password. It never signs anyone in.
export const POST = route(async req => {
  const body = await req.json() as { token?: unknown; password?: unknown }
  refuseOver(await countTry(`op-join:ip:${clientIp(req.headers)}`, 20, 15 * 60 * 1000))
  const token = String(body.token ?? ''), password = String(body.password ?? '').slice(0, 200), email = await readOperatorLink(token)
  if (!email) throw userError('join.dead.title', 410)
  const weak = passwordProblem(password, email)
  if (weak) throw userError(weak)
  const id = await useOperatorLink(token, await hashPassword(password))
  if (!id) throw userError('join.dead.title', 410)
  await operatorLog(id, 'password_set')
  return reply({ ok: true })
})
