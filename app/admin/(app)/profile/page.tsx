import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageStaff } from '@/lib/page'
import { ProfileForms } from './profile-forms'

export async function generateMetadata() { return { title: (await getI18n()).t('profile.title') } }
export default async function ProfilePage() {
  const user = await pageStaff(), { t } = await getI18n()
  if (user.access.operator) return <Denied />
  return <><div className="page-head"><h1>{t('profile.title')}</h1></div><ProfileForms name={user.name} email={user.email} phone={user.phone ?? ''} backupLeft={user.access.identity.totp_backup_codes.length} /></>
}
