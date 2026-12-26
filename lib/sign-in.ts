import { cookies } from 'next/headers'
import { audit } from '@/lib/audit'
import { runAsCompany } from '@/lib/company/current'
import { accessTo, companiesOf, noteSignIn, spendBackupCode, spendTwoStepCode, type Accounts, type Identity } from '@/lib/control/people'
import { LANGUAGE_COOKIE } from '@/lib/i18n'
import { db } from '@/lib/prisma'
import { open } from '@/lib/seal'
import { clearTicket, setTicket } from '@/lib/session'
import { alreadyUsedTotp, matchBackupCode, matchTotp } from '@/lib/two-step'
import { userError } from '@/lib/user-error'

// A 6-digit code from the person's app, or one of their backup codes. Each works once.
export async function checkTwoStep(identity: Identity, code: string, accounts: Accounts = 'identity'): Promise<{ ok: true; backupLeft: number | null } | { ok: false; used: boolean }> {
  const secret = await open('two-step', identity.id, identity.totp_secret)
  const step = secret ? await matchTotp(secret, code, Date.now(), identity.totp_last_step) : null
  if (step != null) return await spendTwoStepCode(identity.id, step, accounts) ? { ok: true, backupLeft: null } : { ok: false, used: true }
  const hash = await matchBackupCode(code, identity.totp_backup_codes)
  const left = hash ? await spendBackupCode(identity.id, hash, accounts) : null
  if (left !== null) return { ok: true, backupLeft: left }
  return { ok: false, used: secret ? await alreadyUsedTotp(secret, code, Date.now(), identity.totp_last_step) : false }
}

// Password and code were right. One company: signed in. Several: the person picks. The choice is checked in openCompany.
export async function finishSignIn(identityId: string, notes: { backupLeft?: number | null; enrolled?: boolean } = {}) {
  await clearTicket('two-step', 'enroll', 'choose', 'reauth')
  const companies = await companiesOf(identityId)
  if (!companies.length) throw userError('login.noCompany', 403)
  await noteSignIn(identityId)
  if (companies.length > 1) { await setTicket('choose', identityId); return { choose: companies } }
  await openCompany(identityId, companies[0].id, undefined, notes)
  return { ok: true }
}

// Starts the session for one company, after checking the person really belongs to it. `issuedAt` keeps the end of the
// shift where it was when someone only switches company.
export async function openCompany(identityId: string, companyId: string, issuedAt?: number, notes: { backupLeft?: number | null; enrolled?: boolean } = {}) {
  const access = await accessTo(identityId, companyId)
  if (!access) throw new Error('FORBIDDEN')
  const profile = await runAsCompany(access.company, async () => {
    const user = await db.user.findUnique({ where: { id: access.userId } })
    if (!user || !user.isActive || user.role === 'CUSTOMER' || user.role === 'OPERATOR') throw userError('login.noCompany', 403)
    await audit(user.id, 'user.signed_in', 'User', user.id)
    if (notes.enrolled) await audit(user.id, 'user.two_step_on', 'User', user.id)
    if (notes.backupLeft != null) await audit(user.id, 'user.backup_code_used', 'User', user.id, { left: notes.backupLeft })
    return db.companyProfile.findUnique({ where: { id: 1 } })
  })
  await setTicket('session', identityId, companyId, issuedAt)
  await clearTicket('choose', 'reauth', 'op-company')
  const jar = await cookies()
  if (!jar.get(LANGUAGE_COOKIE) && profile) jar.set(LANGUAGE_COOKIE, profile.language, { path: '/', sameSite: 'lax', maxAge: 31536000 })
}
