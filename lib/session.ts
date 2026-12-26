import { cookies } from 'next/headers'
import { SignJWT, jwtVerify } from 'jose'
import { accessTo, type Access } from '@/lib/control/people'
import { requestContext } from '@/lib/request-context'
import { isSessionRevoked } from '@/lib/session-revocation'
import { STAFF_SESSION_SECONDS } from '@/lib/session-limits'

// Everything the server signs into a cookie. The session names the person AND the company, so a session for one company
// is never accepted for another. Each kind has its own audience: a ticket can't be used as a session.
// The op- kinds are for whoever runs Erpello (lib/control/operators.ts): no company accepts them, and the other way round.
type Kind = 'session' | 'two-step' | 'enroll' | 'choose' | 'reauth' | 'op-session' | 'op-two-step' | 'op-enroll' | 'op-reauth'
type Claims = { sub: string; cid?: string; iat: number }
const COOKIE: Record<Kind, string> = { session: 'erpello_session', 'two-step': 'erpello_2step', enroll: 'erpello_enroll', choose: 'erpello_choose', reauth: 'erpello_reauth', 'op-session': 'erpello_op', 'op-two-step': 'erpello_op_2step', 'op-enroll': 'erpello_op_enroll', 'op-reauth': 'erpello_op_reauth' }
const SECONDS: Record<Kind, number> = { session: STAFF_SESSION_SECONDS, 'two-step': 600, enroll: 600, choose: 600, reauth: 600, 'op-session': 4 * 60 * 60, 'op-two-step': 600, 'op-enroll': 600, 'op-reauth': 600 }

function secret() {
  const raw = process.env.AUTH_SECRET || ''
  if (raw.length < 32) throw new Error('AUTH_SECRET is required (32 characters or more)')
  return new TextEncoder().encode(raw)
}
export async function signClaims(kind: Kind, sub: string, cid?: string, iat = Math.floor(Date.now() / 1000)) {
  return new SignJWT(cid ? { cid } : {}).setProtectedHeader({ alg: 'HS256' }).setSubject(sub).setIssuer('erpello').setAudience(kind).setIssuedAt(iat).setExpirationTime(iat + SECONDS[kind]).sign(secret())
}
export async function readClaims(kind: Kind, token: string | undefined): Promise<Claims | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secret(), { issuer: 'erpello', audience: kind, algorithms: ['HS256'] })
    if (!payload.sub || typeof payload.iat !== 'number') return null
    return { sub: payload.sub, iat: payload.iat, ...(typeof payload.cid === 'string' ? { cid: payload.cid } : {}) }
  } catch { return null }
}
export async function setTicket(kind: Kind, sub: string, cid?: string, iat?: number) {
  ;(await cookies()).set(COOKIE[kind], await signClaims(kind, sub, cid, iat), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: SECONDS[kind] })
}
export async function readTicket(kind: Kind) { return readClaims(kind, (await cookies()).get(COOKIE[kind])?.value) }
export async function clearTicket(...kinds: Kind[]) { const jar = await cookies(); for (const kind of kinds) jar.delete(COOKIE[kind]) }

export type SessionAccess = Access & { issuedAt: number }
export async function accessFromClaims(claims: Claims | null): Promise<SessionAccess | null> {
  if (!claims?.cid) return null
  if (Math.floor(Date.now() / 1000) - claims.iat > STAFF_SESSION_SECONDS) return null
  const access = await accessTo(claims.sub, claims.cid)
  // 2-step login is required of everyone, and a password change ends every older session.
  if (!access || !access.identity.totp_enabled_at || isSessionRevoked(claims.iat, access.identity.sessions_revoked_at)) return null
  return { ...access, issuedAt: claims.iat }
}

// The signed-in person and company, checked against the control database once per request.
const byRequest: WeakMap<object, Promise<SessionAccess | null>> = ((globalThis as any)[Symbol.for('erpello.sessionAccess')] ??= new WeakMap())
export async function sessionAccess(): Promise<SessionAccess | null> {
  const load = async () => accessFromClaims(await readTicket('session'))
  const ctx = requestContext()
  if (!ctx) return load()
  let found = byRequest.get(ctx)
  if (!found) { byRequest.set(ctx, found = load()); found.catch(() => byRequest.delete(ctx)) }
  return found
}
