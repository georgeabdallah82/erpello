import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { DELIVERY_PILL, DELIVERY_VIEWS } from '@/lib/orders'
import { deliveryList, driverList } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { lastRate } from '@/lib/receivables-server'
import { ArrivedButton } from '../orders/actions'

type Query = { view?: string; driver?: string; q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.deliveries') } }
export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('fulfillments.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, view = DELIVERY_VIEWS.find(v => v === query.view) ?? 'out', q = String(query.q ?? '').trim().slice(0, 120), canSend = hasPermission(user, 'fulfillments.manage'), money = hasPermission(user, 'receivables.manage')
  const [drivers, today, company, rate] = await Promise.all([driverList(), companyToday(), getCompanyProfile(), canSend ? lastRate() : null]), driver = drivers.find(d => d.id === query.driver), seesOrders = hasPermission(user, 'orders.view')
  const { rows, page, pages } = await deliveryList({ q, view, driverId: driver?.id ?? '', page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => `/admin/deliveries?${new URLSearchParams(Object.entries({ view, driver: driver?.id, q, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t('page.deliveries')}</h1><p>{t('deliveries.intro')}</p></div>{view === 'out' && rows.length > 0 && <PrintSheet label={t('deliveries.list')}><article className="paper"><header><div><strong><bdi>{company.name}</bdi></strong></div><div><strong className="paper-title">{t('deliveries.list.title')}</strong><span>{formatDay(new Date(`${today}T00:00:00Z`), locale)}</span>{driver && <span><bdi>{driver.name}</bdi></span>}</div></header>
      <table><thead><tr><th>{t('deliveries.delivery')}</th><th>{t('invoices.customer')}</th><th>{t('orders.address')}</th><th className="num">{t('deliveries.amount')}</th><th>{t('deliveries.signature')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td className="ltr">{r.number}</td><td><bdi>{r.customer}</bdi>{r.phone && <div className="ltr">{r.phone}</div>}</td><td><bdi>{r.address}</bdi>{r.way && <div><bdi>{r.way}</bdi></div>}{r.note && <div><bdi>{r.note}</bdi></div>}</td><td className="num">{formatMoney(r.total, locale)}</td><td /></tr>)}</tbody></table></article></PrintSheet>}</div>
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{DELIVERY_VIEWS.map(v => <Link key={v} href={link({ view: v })} aria-current={v === view ? 'true' : undefined}>{v === 'all' ? t('common.all') : t(`deliveries.view.${v}`)}</Link>)}</nav>
    <Filters action="/admin/deliveries"><input type="hidden" name="view" value={view} /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('deliveries.search.hint')} /></div>{drivers.length > 0 && <div className="field"><label htmlFor="by">{t('deliveries.driver')}</label><select id="by" name="driver" defaultValue={driver?.id ?? ''}><option value="">{t('deliveries.everyDriver')}</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}<button className="btn">{t('common.search')}</button></Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('deliveries.delivery')}</th><th>{t('invoices.customer')}</th><th>{t('orders.address')}</th><th>{t('deliveries.day')}</th><th>{t('deliveries.driver')}</th><th className="num">{t('deliveries.amount')}</th><th>{t('common.status')}</th>{canSend && view === 'out' && <th aria-label={t('deliveries.arrived')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link className="ltr" href={`/admin/deliveries/${r.id}`}>{r.number}</Link><div className="muted">{seesOrders ? <Link className="ltr" href={`/admin/orders/${r.orderId}`}>{r.order}</Link> : <span className="ltr">{r.order}</span>}</div></td><td><bdi>{r.customer}</bdi>{r.phone && <div className="muted"><a className="ltr" href={`tel:${r.phone}`}>{r.phone}</a></div>}</td><td><bdi>{r.address ?? '–'}</bdi>{r.way && <div className="muted"><bdi>{r.way}</bdi></div>}</td><td>{formatDay(r.leftOn, locale)}</td><td>{r.driver ? <bdi>{r.driver}</bdi> : '–'}</td><td className="num">{formatMoney(r.total, locale)}</td><td><span className={DELIVERY_PILL[r.status]}>{t(`deliveries.status.${r.status}`)}</span></td>
      {canSend && view === 'out' && <td className="actions"><ArrivedButton small id={r.id} number={r.number} total={r.total} leftOn={day(r.leftOn)} today={today} rate={rate} takesMoney={money} /></td>}</tr>)}</tbody></table></div> : <p className="card">{t(view === 'out' && !q && !driver ? 'deliveries.empty' : 'deliveries.none')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
