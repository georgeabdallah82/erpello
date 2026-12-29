import { redirect } from 'next/navigation'
import { getCurrentUser, isClosed, type CurrentUser } from '@/lib/auth'
import { visiting } from '@/lib/session'
import { hasPermission, type Permission } from '@/lib/permissions'

// For pages: signed out goes to sign-in; signed in without the permission, or in a company without that part, gets null, and the page shows <Denied />.
export async function pageStaff(): Promise<CurrentUser> { return await getCurrentUser() ?? redirect(await visiting() ? '/operator/login' : '/admin/login') }
export async function pageUser(permission: Permission): Promise<CurrentUser | null> { const user = await pageStaff(); return hasPermission(user, permission) && !await isClosed(user) ? user : null }
