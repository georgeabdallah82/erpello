import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { closedFeatures, type FeatureId } from '@/lib/features'
import { feesOn, reasonsOn, taxes } from '@/lib/lists-server'
import { pageUser } from '@/lib/page'
import { StillKept } from '@/components/till-kept'
import { slipCompany } from '@/lib/till-slip'
import { hasPermission } from '@/lib/permissions'
import { promosNow } from '@/lib/promotions-server'
import { knownRule } from '@/lib/scale-labels'
import { sellers } from '@/lib/salespeople-server'
import { approvers, currentRate, tillCategories, tillItems, tillNow } from '@/lib/till-server'
import { OpenTill } from './open'
import { Till } from './till'

export async function generateMetadata() { return { title: (await getI18n()).t('page.till') } }
export default async function TillPage() {
  const user = await pageUser('pos.sell')
  const { t } = await getI18n(), door = (inside: React.ReactNode) => <div className="till-door"><header className="till-bar"><Link href="/admin" className="till-home"><img src="/brand/erpello-mark-color.svg" alt="" />{t('till.toHome')}</Link></header><div>{inside}</div></div>
  if (!user) return door(<Denied />)
  const [{ shift, registers }, rate, company, managers] = await Promise.all([tillNow(user.id), currentRate(), getCompanyProfile(), approvers()]), canSetUp = hasPermission(user, 'pos.approve')
  if (!shift) return door(<><div className="page-head"><div><h1>{t('page.till')}</h1><p>{t('till.intro')}</p></div></div>
    <StillKept cashierId={user.id} />{registers.length ? <OpenTill registers={registers} rate={rate} /> : <p className="card">{t('till.noRegister')} {canSetUp && <Link href="/admin/till/setup">{t('page.tillSetup')}</Link>}</p>}</>)
  // What the company has, whoever is at the till: the sale is refused otherwise.
  const gone = closedFeatures(user.access.company), sold = (id: FeatureId) => !gone.includes(id)
  const [start, categories, promos, people, taxList, fees, reasons] = await Promise.all([tillItems('', '', shift.register.locationId), tillCategories(), promosNow(), sellers(), taxes(), feesOn(), reasonsOn()])
  return <Till key={shift.id} cashier={{ id: user.id, name: user.name }} company={slipCompany(company)} shift={{ id: shift.id, number: shift.number, register: shift.register.name, location: shift.register.location.name, locationId: shift.register.locationId }} rate={rate} managers={managers} start={start} categories={categories} promos={promos} fees={fees} reasons={reasons} people={people} canSetUp={canSetUp}
    rules={{ step: company.tillStep, taxes: taxList, included: company.pricesWithVat, off: hasPermission(user, 'pos.discount') ? company.tillDiscount : 0, codes: company.tillCodes && sold('coupons'), giftCards: company.tillGiftCards && sold('giftCards'), points: company.tillPoints && sold('points') ? company.pointsLeast : null, scale: sold('scale') ? knownRule(company.scaleRule) : null, quick: sold('quickAdd'), exchange: sold('exchange'), gifts: sold('giftReceipts') }} />
}
