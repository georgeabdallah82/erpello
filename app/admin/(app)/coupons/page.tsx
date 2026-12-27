import { Denied } from '@/components/denied'
import { TillAccepts } from '@/components/till-accepts'
import { companyToday, readDay } from '@/lib/batches'
import { couponList } from '@/lib/codes-server'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { CouponButton } from './coupon-form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.coupons') } }
export default async function CouponsPage() {
  const user = await pageUser('coupons.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), [rows, today, { tillCodes }] = await Promise.all([couponList(), companyToday(), getCompanyProfile()]), canEdit = hasPermission(user, 'coupons.manage'), money = (n: number) => formatMoney(n, locale), day = (d: string) => formatDay(readDay(d)!, locale)
  return <><div className="page-head"><div><h1>{t('page.coupons')}</h1><p>{t('coupons.intro')}</p></div>{canEdit && <CouponButton />}</div>
    {canEdit ? <TillAccepts what="codes" on={tillCodes} /> : !tillCodes && <p className="note">{t('coupons.err.offNow')}</p>}
    {rows.length ? <section className="list"><div className="table-wrap"><table><thead><tr><th>{t('coupons.code')}</th><th className="num">{t('coupons.takes')}</th><th className="num">{t('coupons.min')}</th><th>{t('coupons.from')}</th><th>{t('coupons.to')}</th><th className="num">{t('coupons.used')}</th><th className="num">{t('coupons.given')}</th><th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(c => { const over = !!c.endsOn && c.endsOn < today, full = c.maxUses !== null && c.used >= c.maxUses; return <tr key={c.id}><td><strong className="ltr">{c.code}</strong>{c.oncePerCustomer && <div className="muted">{t('coupons.once')}</div>}</td><td className="num">{c.percent !== null ? <span className="ltr">{`${c.percent}%`}</span> : money(c.amount!)}</td><td className="num">{c.minTotal ? money(c.minTotal) : '\u2013'}</td><td>{c.startsOn ? day(c.startsOn) : '\u2013'}</td><td>{c.endsOn ? day(c.endsOn) : '\u2013'}</td><td className="num">{c.maxUses !== null ? t('coupons.usedOf', { n: c.used, max: c.maxUses }) : c.used}</td><td className="num">{money(c.given)}</td><td><span className={c.active && !over && !full ? 'pill pill-ok' : 'pill'}>{t(!c.active ? 'coupons.off' : over ? 'gifts.state.over' : full ? 'coupons.full' : 'coupons.active')}</span></td>{canEdit && <td className="actions"><CouponButton row={c} /></td>}</tr> })}</tbody></table></div></section> : <p className="card">{t('coupons.empty')}</p>}</>
}
