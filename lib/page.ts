import { redirect } from 'next/navigation'
import { getCurrentUser, type CurrentUser } from '@/lib/auth'
import { visiting } from '@/lib/session'
import { hasPermission, type Permission } from '@/lib/permissions'

// For pages: signed out goes to sign-in; signed in without the permission gets null, and the page shows <Denied />.
export async function pageStaff(): Promise<CurrentUser> { return await getCurrentUser() ?? redirect(await visiting() ? '/operator/login' : '/admin/login') }
export async function pageUser(permission: Permission): Promise<CurrentUser | null> { const user = await pageStaff(); return hasPermission(user, permission) ? user : null }
