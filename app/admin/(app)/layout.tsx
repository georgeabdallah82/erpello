import { Shell } from '@/components/shell'
import { companiesOf } from '@/lib/control/people'
import { getI18n } from '@/lib/i18n/server'
import { pageStaff } from '@/lib/page'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await pageStaff(), { t } = await getI18n()
  const { company, identity, operator } = user.access
  return <Shell company={{ id: company.id, name: company.name }} operator={operator} bought={{ modules: company.modules, off: company.off }} companies={operator ? [] : await companiesOf(identity.id)} permissions={user.permissions}
    user={{ name: user.name, email: user.email, role: user.roleName ?? t(`role.${user.role as 'ADMIN'}`) }}>{children}</Shell>
}
