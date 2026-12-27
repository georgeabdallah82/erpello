import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { paperList } from '@/lib/papers-server'
import { hasPermission } from '@/lib/permissions'
import { PaperKinds, PaperLook } from './forms'

export async function generateMetadata() { return { title: (await getI18n()).t('page.papers') } }
export default async function PapersPage() {
  const user = await pageUser('settings.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), [company, rows] = await Promise.all([getCompanyProfile(), paperList()]), canEdit = hasPermission(user, 'settings.manage')
  return <><div className="page-head"><div><h1>{t('page.papers')}</h1><p>{t('papers.intro')}</p></div></div>
    {!canEdit && <p className="note">{t('company.readOnly')}</p>}
    <PaperLook start={{ paperSize: company.paperSize, paperLogo: company.paperLogo, paperColor: company.paperColor }} hasLogo={!!company.logoFile} canEdit={canEdit} /><PaperKinds rows={rows} canEdit={canEdit} /></>
}
