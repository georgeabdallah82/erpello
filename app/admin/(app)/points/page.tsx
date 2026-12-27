import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { pointList } from '@/lib/points-server'
import { PointRules } from './forms'

export async function generateMetadata() { return { title: (await getI18n()).t('page.points') } }
export default async function PointsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const user = await pageUser('loyalty.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 60), [{ rows, page, pages, owed }, company] = await Promise.all([pointList({ q, page: Math.trunc(Number(query.page)) || 1, size: 50 }), getCompanyProfile()]), many = (n: number) => <span className="ltr">{n.toLocaleString('en-US')}</span>, link = (p: number) => `/admin/points?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`, sees = hasPermission(user, 'customers.view')
  return <><div className="page-head"><div><h1>{t('page.points')}</h1><p>{t('points.intro')}</p></div></div>
    {hasPermission(user, 'loyalty.manage') ? <PointRules start={{ on: company.tillPoints, perDollar: company.pointsPerDollar, least: company.pointsLeast }} /> : !company.tillPoints && <p className="note">{t('points.err.off')}</p>}
    <section className="list"><Filters action="/admin/points"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" autoComplete="off" defaultValue={q} placeholder={t('points.search')} /></div><button className="btn">{t('common.search')}</button></Filters>
      {owed > 0 && <p className="said">{t('points.owed', { points: owed.toLocaleString('en-US'), amount: formatMoney(owed, locale) })}</p>}
      {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('invoices.customer')}</th><th className="num">{t('points.got')}</th><th className="num">{t('points.used')}</th><th className="num">{t('points.left')}</th><th className="num">{t('points.value')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td>{sees ? <Link href={`/admin/customers/${r.id}#points`}><bdi>{r.name}</bdi></Link> : <bdi>{r.name}</bdi>} <span className="muted ltr">{r.code}</span></td><td className="num">{many(r.earned)}</td><td className="num">{many(r.used)}</td><td className="num"><strong>{many(r.left)}</strong></td><td className="num">{formatMoney(r.left, locale)}</td></tr>)}</tbody></table></div> : <p className="card">{t(q ? 'points.none' : 'points.empty')}</p>}
      {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section></>
}
