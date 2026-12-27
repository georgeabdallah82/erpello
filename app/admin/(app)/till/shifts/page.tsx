import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { shiftList } from '@/lib/till-server'

export async function generateMetadata() { return { title: (await getI18n()).t('page.tillShifts') } }
export default async function ShiftsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await pageUser('pos.sell')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { timeZone } = await getCompanyProfile(), { rows, page, pages } = await shiftList({ cashierId: hasPermission(user, 'pos.approve') ? '' : user.id, page: Math.trunc(Number((await searchParams).page)) || 1, size: 50 })
  return <><div className="page-head"><div><h1>{t('page.tillShifts')}</h1><p>{t('till.shifts.intro')}</p></div></div>
    <section className="list">{rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('till.shift')}</th><th>{t('till.register')}</th><th>{t('till.who')}</th><th>{t('till.opened')}</th><th>{t('till.closed')}</th><th className="num">{t('till.salesCount')}</th><th className="num">{t('till.sold')}</th><th className="num">{t('till.difference')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/till/shifts/${r.id}`} className="ltr">{r.number}</Link></td><td><bdi>{r.register}</bdi></td><td><bdi>{r.cashier}</bdi></td><td>{formatDateTime(r.openedAt, locale, timeZone)}</td><td>{r.closedAt ? formatDateTime(r.closedAt, locale, timeZone) : <span className="pill pill-ok">{t('till.isOpen')}</span>}</td><td className="num">{r.sales}</td><td className="num">{formatMoney(r.total, locale)}</td><td className="num">{r.difference === null ? '–' : <span className={r.difference < 0 ? 'ltr bad' : 'ltr'}>{formatMoney(r.difference, locale)}</span>}</td></tr>)}</tbody></table></div> : <p className="card">{t('till.shifts.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={`/admin/till/shifts?page=${page - 1}`}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={`/admin/till/shifts?page=${page + 1}`}>{t('common.next')}</Link>}</nav>}</section></>
}
