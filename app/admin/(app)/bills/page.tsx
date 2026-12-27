import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { companyToday, day } from '@/lib/batches'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { BILL_PILL, BILL_VIEWS, daysLate } from '@/lib/payables'
import { billList } from '@/lib/payables-server'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'

type Query = { view?: string; supplier?: string; q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.bills') } }
export default async function BillsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('payables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, view = BILL_VIEWS.find(v => v === query.view) ?? 'open', q = String(query.q ?? '').trim().slice(0, 120)
  const [suppliers, today] = await Promise.all([db.supplier.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), companyToday()]), supplier = suppliers.find(s => s.id === query.supplier)?.id ?? ''
  const { rows, page, pages } = await billList({ q, supplierId: supplier, view, today, page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => `/admin/bills?${new URLSearchParams(Object.entries({ view, supplier, q, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t('page.bills')}</h1><p>{t('bills.intro')}</p></div>{hasPermission(user, 'payables.manage') && <Link className="btn btn-main" href={`/admin/bills/new${supplier ? `?supplier=${supplier}` : ''}`}>{t('bills.add')}</Link>}</div>
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{BILL_VIEWS.map(v => <Link key={v} href={link({ view: v })} aria-current={v === view ? 'true' : undefined}>{t(`bills.view.${v}`)}</Link>)}</nav>
    <Filters action="/admin/bills"><input type="hidden" name="view" value={view} /><div className="field"><label htmlFor="supplier">{t('products.vendor')}</label><select id="supplier" name="supplier" defaultValue={supplier}><option value="">{t('common.all')}</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('bills.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('bills.bill')}</th><th>{t('products.vendor')}</th><th>{t('bills.issued')}</th><th>{t('bills.due')}</th><th className="num">{t('purchases.total')}</th><th className="num">{t('bills.toPay')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => { const left = r.status === 'VOID' ? 0 : r.total - r.paid, late = left ? daysLate(day(r.dueOn), today) : 0; return <tr key={r.id}>
      <td><Link href={`/admin/bills/${r.id}`} className="ltr">{r.number}</Link>{r.reference && <div className="muted"><bdi>{r.reference}</bdi></div>}</td><td><bdi>{r.supplier}</bdi></td><td>{formatDay(r.issuedOn, locale)}</td><td>{formatDay(r.dueOn, locale)}{late > 0 && <div><span className="pill pill-bad">{t('bills.late', { days: late })}</span></div>}</td>
      <td className="num">{formatMoney(r.total, locale)}</td><td className="num">{formatMoney(left, locale)}</td><td><span className={BILL_PILL[r.status]}>{t(`bills.status.${r.status}`)}</span></td></tr> })}</tbody></table></div> : <p className="card">{t(view === 'open' && !q && !supplier ? 'bills.empty' : 'bills.none')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
