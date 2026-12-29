import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { heldList } from '@/lib/held-returns-server'
import { getI18n } from '@/lib/i18n/server'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { saleList } from '@/lib/till-server'

type Query = { q?: string; shift?: string; check?: string; held?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.tillSales') } }
export default async function TillSalesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('pos.sell')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, all = hasPermission(user, 'pos.approve'), q = String(query.q ?? '').trim().slice(0, 120), shift = String(query.shift ?? ''), check = all && query.check ? '1' : '', { timeZone } = await getCompanyProfile()
  const { rows, page, pages } = await saleList({ q, shiftId: shift, cashierId: all ? '' : user.id, check: Boolean(check), page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = (n: number) => `/admin/till/sales?${new URLSearchParams(Object.entries({ q, shift, check, page: String(n) }).filter(([, v]) => v))}`
  const waiting = await heldList(), tabs = (on: string) => <nav className="tabs" aria-label={t('common.status')}><Link href="/admin/till/sales" aria-current={on === 'all' ? 'true' : undefined}>{t('gifts.view.all')}</Link><Link href="/admin/till/sales?held=1" aria-current={on === 'held' ? 'true' : undefined}>{t('returns.held.tab')}{waiting.length > 0 && ` (${waiting.length})`}</Link>{all && <Link href="/admin/till/sales?check=1" aria-current={on === 'check' ? 'true' : undefined}>{t('till.late.check')}</Link>}</nav>
  if (query.held) return <><div className="page-head"><div><h1>{t('page.tillSales')}</h1><p>{t('returns.held.intro')}</p></div></div><section className="list">{tabs('held')}
    {waiting.length ? <div className="table-wrap"><table><thead><tr><th>{t('till.sale')}</th><th>{t('common.date')}</th><th>{t('bills.back')}</th><th>{t('bills.why')}</th><th>{t('till.cashier')}</th><th>{t('invoices.customer')}</th></tr></thead><tbody>{waiting.map(h => <tr key={h.id}><td><Link href={`/admin/till/sales/${h.saleId}`} className="ltr">{h.sale}</Link></td><td>{formatDateTime(h.at, locale, timeZone)}</td><td>{h.lines.map(l => <div key={l.id}><bdi>{l.name}</bdi> {`\u00d7 ${qty(t, l.quantity, l.measure)}`}</div>)}</td><td><bdi>{h.reason}</bdi></td><td><bdi>{h.by}</bdi></td><td>{h.customer ? <bdi>{h.customer}</bdi> : '–'}</td></tr>)}</tbody></table></div> : <p className="card">{t('returns.held.none')}</p>}</section></>
  return <><div className="page-head"><div><h1>{t('page.tillSales')}</h1><p>{t(all ? 'till.sales.all' : 'till.sales.own')}</p></div></div>
    <section className="list">{tabs(check ? 'check' : 'all')}<Filters action="/admin/till/sales">{check && <input type="hidden" name="check" value="1" />}{shift && <input type="hidden" name="shift" value={shift} />}<div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('till.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('till.sale')}</th><th>{t('common.date')}</th><th>{t('till.register')}</th><th>{t('till.cashier')}</th><th>{t('invoices.customer')}</th><th className="num">{t('till.items')}</th><th className="num">{t('purchases.total')}</th><th className="num">{t('till.returned')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/till/sales/${r.id}`} className="ltr">{r.number}</Link>{r.late && <> <span className={r.check ? 'pill pill-bad' : 'pill'}>{t(r.check ? 'till.late.check' : 'till.late')}</span></>}</td><td>{formatDateTime(r.at, locale, timeZone)}</td><td><bdi>{r.register}</bdi></td><td><bdi>{r.cashier}</bdi></td><td>{r.customer ? <bdi>{r.customer}</bdi> : '–'}</td><td className="num">{r.items}</td><td className="num">{formatMoney(r.total, locale)}</td><td className="num">{r.returned ? formatMoney(r.returned, locale) : '–'}</td></tr>)}</tbody></table></div> : <p className="card">{t(q || check ? 'till.sales.none' : 'till.sales.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section></>
}
