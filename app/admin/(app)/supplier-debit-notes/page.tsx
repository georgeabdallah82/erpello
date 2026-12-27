import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { supplierDebits } from '@/lib/payables-server'

type Query = { q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.supplierDebits') } }
export default async function SupplierDebitsPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!await pageUser('payables.view')) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), { rows, page, pages } = await supplierDebits(q, Math.trunc(Number(query.page)) || 1)
  const link = (n: number) => `/admin/supplier-debit-notes?${new URLSearchParams({ ...(q ? { q } : {}), page: String(n) })}`
  return <><div className="page-head"><div><h1>{t('page.supplierDebits')}</h1><p>{t('debits.supplier.list')}</p></div></div>
    <section className="list"><Filters action="/admin/supplier-debit-notes"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('debits.supplier.search')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('debits.note')}</th><th>{t('products.vendor')}</th><th>{t('bills.bill')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link className="ltr" href={`/admin/supplier-debit-notes/${r.id}`}>{r.number}</Link><div className="muted">{t(r.kind === 'GOODS' ? 'debits.goods' : 'debits.amount')}</div></td><td><bdi>{r.supplier.name}</bdi></td><td><Link className="ltr" href={`/admin/bills/${r.billId}`}>{r.bill.number}</Link></td><td>{formatDay(r.issuedOn, locale)}</td><td><bdi>{r.reason}</bdi></td><td className="num">{formatMoney(r.total, locale)}</td></tr>)}</tbody></table></div> : <p className="card">{t(q ? 'debits.none' : 'debits.supplier.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}</section></>
}
