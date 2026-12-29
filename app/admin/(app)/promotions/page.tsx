import { Denied } from '@/components/denied'
import { readDay } from '@/lib/batches'
import { categories } from '@/lib/categories-server'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { ALL_DAYS, WHOLE_DAY, clockIn, isOn } from '@/lib/promotions'
import { promotionList } from '@/lib/promotions-server'
import { PromotionButton } from './form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.promotions') } }
export default async function PromotionsPage() {
  const user = await pageUser('promotions.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), canEdit = hasPermission(user, 'promotions.manage'), [rows, tree, { timeZone }] = await Promise.all([promotionList(), categories({ isActive: true }), getCompanyProfile()]), now = clockIn(timeZone, new Date())
  // 1 January 2023 was a Sunday.
  const days = [0, 1, 2, 3, 4, 5, 6].map(i => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + i)))), hour = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`, day = (d: string) => formatDay(readDay(d)!, locale)
  const what = (r: typeof rows[number]) => { const percent = r.percentBps / 100; return r.kind === 'PERCENT' ? t('promos.says.percent', { percent }) : t(percent === 100 ? 'promos.says.free' : 'promos.says.get', { buy: r.buyCount!, get: r.getCount!, percent }) }
  const things = (r: typeof rows[number]) => { const all = [...r.groups, ...r.named.map(p => p.name)]; return r.everything ? t('promos.everything') : all.length ? <>{all.slice(0, 3).map((n, i) => <span key={n + i}>{i > 0 && t('common.comma')}<bdi>{n}</bdi></span>)}{all.length > 3 && <> {t('promos.more', { n: all.length - 3 })}</>}</> : t('promos.nothing') }
  const state = (r: typeof rows[number]) => (!r.active ? 'off' : r.endsOn && r.endsOn < now.day ? 'over' : r.startsOn > now.day ? 'soon' : isOn(r, now) ? 'on' : 'waits')
  return <><div className="page-head"><div><h1>{t('page.promotions')}</h1><p>{t('promos.intro')}</p></div>{canEdit && <PromotionButton categories={tree.map(c => ({ id: c.id, name: c.path }))} days={days} />}</div>
    {rows.length ? <section className="list"><div className="table-wrap"><table><thead><tr><th>{t('promos.one')}</th><th>{t('promos.for')}</th><th>{t('promos.when')}</th><th className="num">{t('promos.used')}</th><th className="num">{t('coupons.given')}</th><th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => { const s = state(r); return <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong><div className="muted">{what(r)}</div></td><td>{things(r)}</td>
      <td>{r.startsOn || r.endsOn ? <>{r.startsOn ? day(r.startsOn) : '\u2026'}{' \u2013 '}{r.endsOn ? day(r.endsOn) : '\u2026'}</> : t('promos.always')}{r.days !== ALL_DAYS && <div className="muted">{days.filter((_, i) => r.days & (1 << i)).join(t('common.comma'))}</div>}{(r.fromMinute > 0 || r.toMinute < WHOLE_DAY) && <div className="muted ltr">{`${hour(r.fromMinute)} \u2013 ${hour(r.toMinute)}`}</div>}</td>
      <td className="num">{r.sales}</td><td className="num">{formatMoney(r.given, locale)}</td><td><span className={s === 'on' ? 'pill pill-ok' : 'pill'}>{t(`promos.state.${s}`)}</span></td>{canEdit && <td className="actions"><PromotionButton row={r} categories={tree.map(c => ({ id: c.id, name: c.path }))} days={days} /></td>}</tr> })}</tbody></table></div></section> : <p className="card">{t('promos.empty')}</p>}</>
}
