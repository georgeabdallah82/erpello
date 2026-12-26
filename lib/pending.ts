import { identityById } from '@/lib/control/people'
import { readTicket } from '@/lib/session'
import { isSessionRevoked } from '@/lib/session-revocation'
import { userError } from '@/lib/user-error'

// Who is part-way through signing in: the password was right a few minutes ago (a signed cookie says whose).
export async function pendingIdentity(kind: 'two-step' | 'enroll' | 'choose') {
  const claims = await readTicket(kind)
  const identity = claims ? await identityById(claims.sub) : null
  if (!claims || !identity?.is_active || isSessionRevoked(claims.iat, identity.sessions_revoked_at) || Boolean(identity.totp_enabled_at) === (kind === 'enroll')) throw userError('login.expired', 401, 'RESTART')
  return identity
}
