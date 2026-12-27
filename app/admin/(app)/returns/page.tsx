import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { returnList } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'

type Query = { q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.returns') } }
export default async function ReturnsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('returns.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), [{ rows, page, pages }, { timeZone }] = await Promise.all([returnList({ q, page: Math.trunc(Number(query.page)) || 1, size: 50 }), getCompanyProfile()])
  const link = (n: number) => `/admin/returns?${new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })}`, sees = { credit: hasPermission(user, 'receivables.view'), till: hasPermission(user, 'pos.sell') || hasPermission(user, 'receivables.view') }
  return <><div className="page-head"><div><h1>{t('page.returns')}</h1><p>{t('returns.intro')}</p></div></div>
    <section className="list"><Filters action="/admin/returns"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('returns.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('returns.number')}</th><th>{t('common.date')}</th><th>{t('invoices.customer')}</th><th>{t('returns.from')}</th><th>{t('bills.why')}</th><th>{t('stock.what')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td>{r.kind === 'credit' && sees.credit ? <Link className="ltr" href={`/admin/credit-notes/${r.id}`}>{r.number}</Link> : <span className="ltr">{r.number}</span>}<div className="muted">{t(`returns.kind.${r.kind}`)}</div></td><td>{formatDateTime(r.on, locale, timeZone)}</td><td>{r.customer ? <bdi>{r.customer}</bdi> : <span className="muted">{t('returns.passer')}</span>}</td>
      <td>{sees[r.kind] ? <Link className="ltr" href={r.kind === 'credit' ? `/admin/invoices/${r.fromId}` : `/admin/till/sales/${r.fromId}`}>{r.from}</Link> : <span className="ltr">{r.from}</span>}</td><td><bdi>{r.reason}</bdi></td><td>{t(r.goods ? 'returns.goods' : 'returns.money')}</td><td className="num">{formatMoney(r.total, locale)}</td></tr>)}</tbody></table></div> : <p className="card">{t(q ? 'returns.none' : 'returns.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
