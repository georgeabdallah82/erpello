import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { membersOf } from '@/lib/control/people'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { ITS_PEOPLE, cleanPermissions, hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { UsersAdmin } from './users-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('users.title') } }
export default async function UsersPage() {
  const user = await pageUser('users.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n()
  const [people, roles, members, profile] = await Promise.all([
    db.user.findMany({ where: ITS_PEOPLE, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    db.staffRole.findMany({ orderBy: { name: 'asc' } }), membersOf(user.access.company.id), getCompanyProfile(),
  ])
  return <><div className="page-head"><div><h1>{t('users.title')}</h1><p>{t('users.intro')}</p></div></div>
    <UsersAdmin me={user.id} bought={{ modules: user.access.company.modules, off: user.access.company.off }} canManage={hasPermission(user, 'users.manage')} roles={roles.map(r => ({ id: r.id, name: r.name, description: r.description, permissions: cleanPermissions(r.permissions) }))}
      people={people.map(p => {
        const member = members.find(m => m.user_id === p.id)
        return { id: p.id, name: p.name, email: p.email, phone: p.phone ?? '', role: p.staffRoleId ? `custom:${p.staffRoleId}` : p.role, state: !p.isActive ? 'off' as const : member ? 'active' as const : 'invited' as const, lastLogin: member?.last_login_at ? formatDateTime(member.last_login_at, locale, profile.timeZone) : null }
      })} /></>
}
