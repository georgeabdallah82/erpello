import type { Role } from '@prisma/client'
import { headers } from 'next/headers'
import { assertOperatorConfirmed } from '@/lib/control/operators'
import { db } from '@/lib/prisma'
import { closedFeatures, under, withinBought, type FeatureId } from '@/lib/features'
import { hasPermission, permissionsFor, cleanPermissions, type Permission } from '@/lib/permissions'
import { isSessionRevoked } from '@/lib/session-revocation'
import { readTicket, sessionAccess, type SessionAccess } from '@/lib/session'
import { userError } from '@/lib/user-error'

// The signed-in staff member: their row in the current company's database, with what their role allows there.
export type CurrentUser = { id: string; name: string; email: string; phone: string | null; role: Role; staffRoleId: string | null; roleName: string | null; permissions: Permission[]; closed: FeatureId[]; access: SessionAccess }

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const access = await sessionAccess()
  if (!access) return null
  const user = await db.user.findUnique({ where: { id: access.userId }, include: { staffRole: true } })
  if (!user || !user.isActive || user.role === 'CUSTOMER' || isSessionRevoked(access.issuedAt, user.sessionsRevokedAt) || access.operator !== (user.role === 'OPERATOR')) return null
  // Never more than the company has bought. Whoever runs Erpello sees every module and every part of it, in every client.
  const own = user.staffRoleId ? cleanPermissions(user.staffRole?.permissions) : permissionsFor(user.role), permissions = access.operator ? own : withinBought(own, access.company)
  return { id: user.id, name: user.name, email: access.operator ? access.identity.email : user.email, phone: user.phone, role: user.role, staffRoleId: user.staffRoleId, roleName: user.staffRole?.name ?? null, permissions, closed: access.operator ? [] : closedFeatures(access.company), access }
}
// Whether this person has a part of a module (lib/features.ts), for a button or a section on a page that stays open without it.
export const sees = (user: Pick<CurrentUser, 'closed'>, id: FeatureId) => !user.closed.includes(id)
// The page or API that is asked for belongs to a part their company hasn't got. The address is the one proxy.ts wrote down.
export async function isClosed(user: CurrentUser) { const at = (await headers()).get('x-pathname'); return at !== null && under(at, user.closed) }
export async function requireStaff() {
  const user = await getCurrentUser()
  if (!user) throw new Error('UNAUTHORIZED')
  // Two companies in two tabs share one sign-in. A page says which company it was showing, and anything it asks of
  // another one is refused. It can only refuse: which company answers never depends on it.
  const shown = (await headers()).get('x-erpello-shown')
  if (shown && shown !== user.access.company.id) throw userError('error.otherCompany', 409, 'OTHER_COMPANY')
  if (await isClosed(user)) throw new Error('FORBIDDEN')
  return user
}
// A person's own sign-in. Whoever runs Erpello has theirs elsewhere.
export async function requireOwnAccount() { const user = await requireStaff(); if (user.access.operator) throw userError('operator.err.ownAccount', 403); return user }
// The client's admin (SUPER_ADMIN in the database), or whoever runs Erpello, above them.
export const isAdmin = (user: { role: Role }) => user.role === 'SUPER_ADMIN' || user.role === 'OPERATOR'
// For an API that several parts share.
export function requireFeature(user: CurrentUser, id: FeatureId) { if (!sees(user, id)) throw new Error('FORBIDDEN') }
export async function requirePermission(permission: Permission) { const user = await requireStaff(); if (!hasPermission(user, permission)) throw new Error('FORBIDDEN'); return user }

// What could take over or lock out an account also needs the password or a 2-step code from the last few minutes. The
// REAUTH_REQUIRED code tells the screen to ask.
export async function assertRecentSignIn(user: CurrentUser) {
  if (user.access.operator) return assertOperatorConfirmed(user.access.identity)
  const claims = await readTicket('reauth')
  if (!claims || claims.sub !== user.access.identity.id || claims.cid !== user.access.company.id) throw userError('reauth.needed', 403, 'REAUTH_REQUIRED')
}
