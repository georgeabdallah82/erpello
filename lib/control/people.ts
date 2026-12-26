import { createHash, randomBytes } from 'node:crypto'
import { control } from '@/lib/control/db'
import { COMPANY_COLUMNS, companyFromRow, type Company } from '@/lib/control/companies'

// People who sign in, and which companies they belong to. What they may do in a company is in that company's own
// database (User.role), never here.
export type Identity = { id: string; email: string; password_hash: string; is_active: boolean; totp_secret: string | null; totp_enabled_at: Date | null; totp_last_step: number | null; totp_backup_codes: string[]; sessions_revoked_at: Date | null; last_login_at: Date | null }

export const normalEmail = (value: unknown) => String(value ?? '').trim().toLowerCase().slice(0, 254)
export const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

export async function identityByEmail(email: string) { return (await control<Identity>('SELECT * FROM identity WHERE email = $1', [email]))[0] ?? null }
export async function identityById(id: string) { return (await control<Identity>('SELECT * FROM identity WHERE id = $1', [id]))[0] ?? null }

// `operator`: not one of the company's people but whoever runs Erpello (lib/control/visits.ts).
export type Access = { identity: Identity; company: Company; userId: string; operator: boolean }
// The one question behind every signed-in request: may this person open this company, now?
export async function accessTo(identityId: string, companyId: string): Promise<Access | null> {
  const [row] = await control(`SELECT ${COMPANY_COLUMNS}, m.user_id, to_jsonb(i) AS identity FROM membership m
    JOIN company c ON c.id = m.company_id AND c.status = 'active' JOIN identity i ON i.id = m.identity_id AND i.is_active
    WHERE m.identity_id = $1 AND m.company_id = $2 AND m.is_active`, [identityId, companyId])
  if (!row) return null
  const date = (v: string | null) => (v ? new Date(v) : null)
  const i = row.identity
  return { company: await companyFromRow(row), userId: row.user_id, operator: false, identity: { ...i, totp_enabled_at: date(i.totp_enabled_at), sessions_revoked_at: date(i.sessions_revoked_at), last_login_at: date(i.last_login_at) } }
}
export async function companiesOf(identityId: string): Promise<{ id: string; name: string }[]> {
  return control(`SELECT c.id, c.name FROM membership m JOIN company c ON c.id = m.company_id AND c.status = 'active' WHERE m.identity_id = $1 AND m.is_active ORDER BY c.name, c.id`, [identityId])
}

export type Member = { user_id: string; identity_id: string; is_active: boolean; two_step: boolean; last_login_at: Date | null; companies: number }
// `companies`: how many companies the person belongs to. More than one: this company may not reset their sign-in.
export async function membersOf(companyId: string): Promise<Member[]> {
  return control(`SELECT m.user_id, m.identity_id, m.is_active, i.totp_enabled_at IS NOT NULL AS two_step, i.last_login_at,
    (SELECT count(*)::int FROM membership x WHERE x.identity_id = m.identity_id) AS companies
    FROM membership m JOIN identity i ON i.id = m.identity_id WHERE m.company_id = $1`, [companyId])
}
export async function setMemberActive(companyId: string, userId: string, active: boolean) {
  await control('UPDATE membership SET is_active = $3 WHERE company_id = $1 AND user_id = $2', [companyId, userId, active])
}

// ---- One-use links ----
export type Link = { kind: 'join' | 'reset'; company_id: string; company: string; user_id: string; email: string; identity_id: string | null; clears_two_step: boolean; known: boolean }
const tokenHash = (token: string) => createHash('sha256').update(`access-link:${token}`).digest('hex')
const LINK_HOURS = { join: 72, reset: 24 }

// A new link replaces any older one that person had for the same purpose.
export async function createLink(input: { kind: 'join' | 'reset'; companyId: string; userId: string; email: string; identityId?: string | null; clearsTwoStep?: boolean; byOperator?: boolean }) {
  const token = randomBytes(32).toString('base64url')
  await control(`WITH old AS (DELETE FROM access_link WHERE company_id = $3 AND user_id = $4 AND kind = $2 AND used_at IS NULL)
    INSERT INTO access_link (token_hash, kind, company_id, user_id, email, identity_id, clears_two_step, by_operator, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + $9 * interval '1 hour')`,
  [tokenHash(token), input.kind, input.companyId, input.userId, input.email, input.identityId ?? null, !!input.clearsTwoStep, !!input.byOperator, LINK_HOURS[input.kind]])
  return token
}
export async function readLink(token: string): Promise<Link | null> {
  if (!/^[\w-]{40,50}$/.test(token)) return null
  return (await control<Link>(`SELECT l.kind, l.company_id, c.name AS company, l.user_id, l.email, l.identity_id, l.clears_two_step, i.id IS NOT NULL AS known
    FROM access_link l JOIN company c ON c.id = l.company_id AND c.status = 'active' LEFT JOIN identity i ON i.email = l.email
    WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > now()`, [tokenHash(token)]))[0] ?? null
}
export async function dropLinks(companyId: string, userId: string) { await control('DELETE FROM access_link WHERE company_id = $1 AND user_id = $2 AND used_at IS NULL', [companyId, userId]) }

const USE = `UPDATE access_link SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`
const JOIN = `INSERT INTO membership (identity_id, company_id, user_id)`
// Someone new: their sign-in and their membership are made together, or not at all.
export async function joinAsNew(token: string, passwordHash: string): Promise<boolean> {
  return (await control(`WITH link AS (${USE} AND kind = 'join' RETURNING *),
    person AS (INSERT INTO identity (id, email, password_hash) SELECT $2, email, $3 FROM link RETURNING id)
    ${JOIN} SELECT person.id, link.company_id, link.user_id FROM person, link RETURNING user_id`, [tokenHash(token), `id_${crypto.randomUUID().replaceAll('-', '')}`, passwordHash])).length === 1
}
// Someone who already signs in to another company: only their membership is added. The caller checked their password.
export async function joinAsKnown(token: string, identityId: string): Promise<boolean> {
  return (await control(`WITH link AS (${USE} AND kind = 'join' AND email = (SELECT email FROM identity WHERE id = $2) RETURNING *)
    ${JOIN} SELECT $2, company_id, user_id FROM link ON CONFLICT (identity_id, company_id) DO UPDATE SET is_active = true, user_id = EXCLUDED.user_id RETURNING user_id`, [tokenHash(token), identityId])).length === 1
}
// Every older session ends. A link made by one company's owner stops working once the person belongs to another company
// too: otherwise that owner could sign in to the other company as them.
export async function resetPassword(token: string, passwordHash: string): Promise<boolean> {
  return (await control(`WITH link AS (${USE} AND kind = 'reset' RETURNING *)
    UPDATE identity i SET password_hash = $2, sessions_revoked_at = now(),
      totp_secret = CASE WHEN link.clears_two_step THEN NULL ELSE i.totp_secret END,
      totp_enabled_at = CASE WHEN link.clears_two_step THEN NULL ELSE i.totp_enabled_at END,
      totp_last_step = CASE WHEN link.clears_two_step THEN NULL ELSE i.totp_last_step END,
      totp_backup_codes = CASE WHEN link.clears_two_step THEN '{}' ELSE i.totp_backup_codes END
    FROM link WHERE i.id = link.identity_id
      AND (link.by_operator OR (SELECT count(*) FROM membership m WHERE m.identity_id = i.id) = 1) RETURNING i.id`, [tokenHash(token), passwordHash])).length === 1
}
export async function changePassword(identityId: string, passwordHash: string) { await control('UPDATE identity SET password_hash = $2, sessions_revoked_at = now() WHERE id = $1', [identityId, passwordHash]) }

// ---- 2-step login ----
// The same steps for a company's people and for whoever runs Erpello, each in their own table.
export type Accounts = 'identity' | 'operator_account'
export async function startTwoStep(id: string, sealedSecret: string, accounts: Accounts = 'identity') {
  // Never over a set-up that is already on.
  await control(`UPDATE ${accounts} SET totp_secret = $2, totp_last_step = NULL, totp_backup_codes = '{}' WHERE id = $1 AND totp_enabled_at IS NULL`, [id, sealedSecret])
}
export async function turnOnTwoStep(id: string, step: number, backupHashes: string[], accounts: Accounts = 'identity') {
  return (await control(`UPDATE ${accounts} SET totp_enabled_at = now(), totp_last_step = $2, totp_backup_codes = $3, sessions_revoked_at = now() WHERE id = $1 AND totp_enabled_at IS NULL RETURNING id`, [id, step, backupHashes])).length === 1
}
// Each code signs in once: false when another sign-in used it (or a later one) in the meantime.
export async function spendTwoStepCode(id: string, step: number, accounts: Accounts = 'identity') {
  return (await control(`UPDATE ${accounts} SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2) RETURNING id`, [id, step])).length === 1
}
export async function spendBackupCode(id: string, hash: string, accounts: Accounts = 'identity'): Promise<number | null> {
  const [row] = await control<{ left: number }>(`UPDATE ${accounts} SET totp_backup_codes = array_remove(totp_backup_codes, $2) WHERE id = $1 AND $2 = ANY(totp_backup_codes) RETURNING cardinality(totp_backup_codes) AS left`, [id, hash])
  return row ? row.left : null
}
export async function replaceBackupCodes(id: string, hashes: string[]) { await control('UPDATE identity SET totp_backup_codes = $2 WHERE id = $1', [id, hashes]) }
export async function noteSignIn(id: string, accounts: Accounts = 'identity') { await control(`UPDATE ${accounts} SET last_login_at = now() WHERE id = $1`, [id]) }
