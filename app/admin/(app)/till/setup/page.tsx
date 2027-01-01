import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { currentRate, registers } from '@/lib/till-server'
import { knownRule } from '@/lib/scale-labels'
import { sees } from '@/lib/auth'
import { Pin, Rate, Registers, Rules, Scale } from './setup'

export async function generateMetadata() { return { title: (await getI18n()).t('page.tillSetup') } }
export default async function TillSetupPage() {
  const user = await pageUser('pos.approve') ?? await pageUser('pos.rates')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), manages = hasPermission(user, 'pos.approve'), [rate, rates, list, locations, c, pin] = await Promise.all([currentRate(), db.posExchangeRate.findMany({ orderBy: { createdAt: 'desc' }, take: 5 }), registers(), db.storeLocation.findMany({ where: { status: 'ACTIVE' }, orderBy: { name: 'asc' }, select: { id: true, name: true } }), getCompanyProfile(), db.posManagerPin.count({ where: { userId: user.id } })])
  return <><div className="page-head"><div><h1>{t('page.tillSetup')}</h1><p>{t('till.setup.intro')}</p></div></div>
    <section className="card stack"><h2>{t('till.rate')}</h2><p>{t('till.rate.hint')}</p><Rate rate={rate} canEdit={hasPermission(user, 'pos.rates')} />{rates.length > 1 && <ul className="plain-list">{rates.map(r => <li key={r.id}><span className="ltr">{r.lbpPerUsd.toLocaleString('en-US')}</span> <span className="muted">{formatDateTime(r.createdAt, locale, c.timeZone)}</span></li>)}</ul>}</section>
    {manages && <><Registers locations={locations} rows={list.map(r => ({ id: r.id, name: r.name, locationId: r.locationId, location: r.location.name, active: r.status === 'ACTIVE', open: r.shifts.length > 0 }))} />
      <Rules rules={{ discount: c.tillDiscount, return: c.tillReturn, difference: c.tillDifference, step: c.tillStep, note: c.receiptNote ?? '' }} />{sees(user, 'scale') && <Scale rule={knownRule(c.scaleRule)} />}{!user.access.operator && <Pin has={pin > 0} />}</>}</>
}
