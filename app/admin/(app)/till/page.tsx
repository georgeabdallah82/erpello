import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { approvers, currentRate, tillItems, tillNow } from '@/lib/till-server'
import { OpenTill } from './open'
import { Till } from './till'

export async function generateMetadata() { return { title: (await getI18n()).t('page.till') } }
export default async function TillPage() {
  const user = await pageUser('pos.sell')
  if (!user) return <Denied />
  const { t } = await getI18n(), [{ shift, registers }, rate, company, managers] = await Promise.all([tillNow(user.id), currentRate(), getCompanyProfile(), approvers()]), canSetUp = hasPermission(user, 'pos.approve')
  if (!shift) return <><div className="page-head"><div><h1>{t('page.till')}</h1><p>{t('till.intro')}</p></div></div>
    {registers.length ? <OpenTill registers={registers} rate={rate} /> : <p className="card">{t('till.noRegister')} {canSetUp && <Link href="/admin/till/setup">{t('page.tillSetup')}</Link>}</p>}</>
  return <Till key={shift.id} shift={{ id: shift.id, number: shift.number, register: shift.register.name, location: shift.register.location.name }} rate={rate} managers={managers} start={await tillItems('', '', shift.register.locationId)} canSetUp={canSetUp}
    rules={{ step: company.tillStep, vatBps: company.vatBps, included: company.pricesWithVat }} />
}
