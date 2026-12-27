import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { companyToday } from '@/lib/batches'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { BILL_PILL, BILL_VIEWS } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { invoiceList } from '@/lib/receivables-server'

type Query = { view?: string; q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.debits') } }
// Debit notes are invoices with a name and numbers of their own: they open on the invoice's page.
export default async function DebitNotesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('receivables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, view = BILL_VIEWS.find(v => v === query.view) ?? 'all', q = String(query.q ?? '').trim().slice(0, 120)
  const { rows, page, pages } = await invoiceList({ kind: 'DEBIT_NOTE', q, customerId: '', view, today: await companyToday(), page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => `/admin/debit-notes?${new URLSearchParams(Object.entries({ view, q, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t('page.debits')}</h1><p>{t('debits.intro')}</p></div>{hasPermission(user, 'receivables.manage') && <Link className="btn btn-main" href="/admin/invoices/new?kind=debit">{t('debits.add')}</Link>}</div>
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{BILL_VIEWS.map(v => <Link key={v} href={link({ view: v })} aria-current={v === view ? 'true' : undefined}>{t(v === 'open' ? 'invoices.view.open' : `bills.view.${v}`)}</Link>)}</nav>
    <Filters action="/admin/debit-notes"><input type="hidden" name="view" value={view} /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('invoices.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('debits.note')}</th><th>{t('invoices.customer')}</th><th>{t('common.date')}</th><th className="num">{t('purchases.total')}</th><th className="num">{t('invoices.left')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link href={`/admin/invoices/${r.id}`} className="ltr">{r.number}</Link></td><td><bdi>{r.customer}</bdi></td><td>{formatDay(r.issuedOn, locale)}</td><td className="num">{formatMoney(r.total, locale)}</td><td className="num">{formatMoney(r.status === 'VOID' ? 0 : r.total - r.paid, locale)}</td><td><span className={BILL_PILL[r.status]}>{t(`bills.status.${r.status}`)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t(q || view !== 'all' ? 'debits.none' : 'debits.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section></>
}
