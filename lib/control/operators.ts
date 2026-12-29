import { createHash, randomBytes } from 'node:crypto'
import { control } from '@/lib/control/db'
import { clearTries, countTry } from '@/lib/control/limits'
import type { Identity } from '@/lib/control/people'
import { knownFeatures, type FeatureId } from '@/lib/features'
import { knownModules, type ModuleId } from '@/lib/modules'
import { verifyPassword } from '@/lib/password'
import { readTicket, setTicket } from '@/lib/session'
import { isSessionRevoked } from '@/lib/session-revocation'
import { userError } from '@/lib/user-error'

// Whoever runs Erpello: their own accounts, links and sessions, never shared with a company's people.
export const OPERATOR = 'operator_account'
export async function operatorByEmail(email: string) { return (await control<Identity>('SELECT * FROM operator_account WHERE email = $1', [email]))[0] ?? null }
const operatorById = async (id: string) => (await control<Identity>('SELECT * FROM operator_account WHERE id = $1', [id]))[0] ?? null

export async function currentOperator(): Promise<Identity | null> {
  const claims = await readTicket('op-session'), account = claims ? await operatorById(claims.sub) : null
  return claims && account?.is_active && account.totp_enabled_at && !isSessionRevoked(claims.iat, account.sessions_revoked_at) ? account : null
}
export async function requireOperator() { const operator = await currentOperator(); if (!operator) throw new Error('UNAUTHORIZED'); return operator }
export async function pendingOperator(kind: 'op-two-step' | 'op-enroll') {
  const claims = await readTicket(kind), account = claims ? await operatorById(claims.sub) : null
  if (!claims || !account?.is_active || isSessionRevoked(claims.iat, account.sessions_revoked_at) || Boolean(account.totp_enabled_at) === (kind === 'op-enroll')) throw userError('login.expired', 401, 'RESTART')
  return account
}
export async function assertOperatorConfirmed(operator: Identity) { if ((await readTicket('op-reauth'))?.sub !== operator.id) throw userError('reauth.needed', 403, 'REAUTH_REQUIRED') }
// "Confirm it's you", on their own page and inside a client's company alike. It lasts 10 minutes.
export async function confirmOperator(operator: Identity, answer: string) {
  const limit = await countTry(`op-reauth:${operator.id}`, 6, 15 * 60 * 1000)
  if (!limit.allowed) throw userError('error.tooMany', 429, 'TOO_MANY', { minutes: Math.ceil(limit.retryAfterSeconds / 60) })
  const looksLikeCode = /^\s*(\d[\s\d]{5,7}|[a-z0-9]{4}-?[a-z0-9]{4})\s*$/i.test(answer)
  const { checkTwoStep } = await import('@/lib/sign-in')
  if (!await verifyPassword(answer, operator.password_hash) && !(looksLikeCode && (await checkTwoStep(operator, answer.trim(), OPERATOR)).ok)) throw userError('reauth.wrong', 401)
  await clearTries(`op-reauth:${operator.id}`)
  await setTicket('op-reauth', operator.id)
}

const tokenHash = (token: string) => createHash('sha256').update(`operator-link:${token}`).digest('hex')
const LIVE = 'used_at IS NULL AND expires_at > now()'
// Only scripts/company.ts calls this: whoever can run it already holds the keys to everything.
export async function createOperatorLink(email: string) {
  const token = randomBytes(32).toString('base64url')
  await control(`WITH old AS (DELETE FROM operator_link WHERE email = $2 AND used_at IS NULL) INSERT INTO operator_link (token_hash, email, expires_at) VALUES ($1, $2, now() + interval '24 hours')`, [tokenHash(token), email])
  return token
}
export async function readOperatorLink(token: string): Promise<string | null> {
  if (!/^[\w-]{40,50}$/.test(token)) return null
  return (await control<{ email: string }>(`SELECT email FROM operator_link WHERE token_hash = $1 AND ${LIVE}`, [tokenHash(token)]))[0]?.email ?? null
}
// Makes the sign-in, or starts it afresh: new password, 2-step login set up again, every session ended.
export async function useOperatorLink(token: string, passwordHash: string): Promise<string | null> {
  return (await control<{ id: string }>(`WITH link AS (UPDATE operator_link SET used_at = now() WHERE token_hash = $1 AND ${LIVE} RETURNING email)
    INSERT INTO operator_account (id, email, password_hash) SELECT $2, email, $3 FROM link
    ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = true, totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL, totp_backup_codes = '{}', sessions_revoked_at = now()
    RETURNING id`, [tokenHash(token), `op_${crypto.randomUUID().replaceAll('-', '')}`, passwordHash]))[0]?.id ?? null
}

export async function operatorLog(operatorId: string, action: string, companyId: string | null = null, details: object = {}) {
  await control('INSERT INTO operator_log (operator_id, action, company_id, details) VALUES ($1, $2, $3, $4)', [operatorId, action, companyId, JSON.stringify(details)])
}
export type LogRow = { id: string; action: string; email: string | null; company: string | null; created_at: Date }
export const recentLog = () => control<LogRow>('SELECT l.id::text, l.action, o.email, c.name AS company, l.created_at FROM operator_log l LEFT JOIN operator_account o ON o.id = l.operator_id LEFT JOIN company c ON c.id = l.company_id ORDER BY l.id DESC LIMIT 30')
export type CompanyRow = { id: string; name: string; status: 'active' | 'suspended'; owner_email: string | null; is_canary: boolean; schema_version: string | null; failed: boolean; people: number; modules: ModuleId[]; off: FeatureId[]; created_at: Date }
// Only what this database knows. Nothing here opens a company's own database.
export const allCompanies = async () => (await control<CompanyRow>(`SELECT c.id, c.name, c.status, c.owner_email, c.modules, c.features_off AS off, c.is_canary, c.schema_version, c.schema_error IS NOT NULL AS failed, c.created_at,
  (SELECT count(*)::int FROM membership m WHERE m.company_id = c.id AND m.is_active) AS people FROM company c ORDER BY c.created_at DESC, c.id`)).map(c => ({ ...c, modules: knownModules(c.modules), off: knownFeatures(c.off) }))
export async function setCompanyModules(id: string, modules: ModuleId[], off: FeatureId[]) { if (!(await control('UPDATE company SET modules = $2, features_off = $3 WHERE id = $1 RETURNING id', [id, modules, off])).length) throw userError('operator.err.gone', 404) }
export async function setCompanyStatus(id: string, status: 'active' | 'suspended') { return (await control('UPDATE company SET status = $2 WHERE id = $1 AND status <> $2 RETURNING id', [id, status])).length === 1 }
