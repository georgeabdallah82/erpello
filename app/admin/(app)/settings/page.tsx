import { Denied } from '@/components/denied'
import { COUNTRIES, TIME_ZONES, getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { CompanyForm } from './company-form'

export async function generateMetadata() { return { title: (await getI18n()).t('company.title') } }
export default async function CompanyPage() {
  const user = await pageUser('settings.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { updatedAt: _, ...profile } = await getCompanyProfile()
  const names = new Intl.DisplayNames([locale], { type: 'region' })
  const countries = COUNTRIES.map(code => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name, locale))
  return <><div className="page-head"><div><h1>{t('company.title')}</h1><p>{t('company.intro')}</p></div></div>
    <CompanyForm profile={profile} countries={countries} timeZones={TIME_ZONES} canEdit={hasPermission(user, 'settings.manage')} /></>
}
