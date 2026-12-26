import type { Role } from '@prisma/client'
import { db } from '@/lib/prisma'
import { hasPermission, permissionsFor, cleanPermissions, type Permission } from '@/lib/permissions'
import { isSessionRevoked } from '@/lib/session-revocation'
import { readTicket, sessionAccess, type SessionAccess } from '@/lib/session'
import { userError } from '@/lib/user-error'

// The signed-in staff member: their row in the current company's database, with what their role allows there.
export type CurrentUser = { id: string; name: string; email: string; phone: string | null; role: Role; staffRoleId: string | null; roleName: string | null; permissions: Permission[]; access: SessionAccess }

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const access = await sessionAccess()
  if (!access) return null
  const user = await db.user.findUnique({ where: { id: access.userId }, include: { staffRole: true } })
  if (!user || !user.isActive || user.role === 'CUSTOMER' || isSessionRevoked(access.issuedAt, user.sessionsRevokedAt)) return null
  const permissions = user.staffRoleId ? cleanPermissions(user.staffRole?.permissions) : permissionsFor(user.role)
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role, staffRoleId: user.staffRoleId, roleName: user.staffRole?.name ?? null, permissions, access }
}
export async function requireStaff() { const user = await getCurrentUser(); if (!user) throw new Error('UNAUTHORIZED'); return user }
export async function requirePermission(permission: Permission) { const user = await requireStaff(); if (!hasPermission(user, permission)) throw new Error('FORBIDDEN'); return user }

// What could take over or lock out an account also needs the password or a 2-step code from the last few minutes. The
// REAUTH_REQUIRED code tells the screen to ask.
export async function assertRecentSignIn(user: CurrentUser) {
  const claims = await readTicket('reauth')
  if (!claims || claims.sub !== user.access.identity.id || claims.cid !== user.access.company.id) throw userError('reauth.needed', 403, 'REAUTH_REQUIRED')
}
