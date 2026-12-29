import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Paper, sayTo, type Say } from '@/components/paper'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { qty, qtyWords } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { DELIVERY_PILL } from '@/lib/orders'
import { deliveryPage, driverList } from '@/lib/orders-server'
import { packText } from '@/lib/packs'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { lastRate } from '@/lib/receivables-server'
import { ArrivedButton, BackButton, DriverButton } from '../../orders/actions'
import { RecordPage } from '@/components/record'
import { stepsOf } from '@/lib/steps'

export async function generateMetadata() { return { title: (await getI18n()).t('deliveries.delivery') } }
export default async function DeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('fulfillments.view')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, { id } = await params, [d, today, company, drivers, rate] = await Promise.all([deliveryPage(id), companyToday(), getCompanyProfile(), driverList(), lastRate()])
  if (!d) notFound()
  const customer = d.order.customer, theirs = sayTo(customer), out = d.status === 'OUT', canSend = hasPermission(user, 'fulfillments.manage') && out, taking = drivers.filter(x => x.active || x.id === d.driverId)
  const goods = ({ t }: Say) => <table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th></tr></thead><tbody>{d.lines.map(({ id, quantity, serials, orderLine: l }) => <tr key={id}><td><bdi>{l.description}</bdi>{serials.length > 0 && <div className="muted">{t('serials.short')} <bdi className="ltr">{serials.join(', ')}</bdi></div>}</td><td className="num">{l.packSize ? <><bdi className="packed">{packText(quantity, l, t)}</bdi><div className="muted">{qtyWords(t, quantity, l.measure)}</div></> : <bdi>{qty(t, quantity, l.measure)}</bdi>}</td></tr>)}</tbody></table>
  const actions = <>{canSend && <><ArrivedButton id={d.id} number={d.number} total={d.total} leftOn={day(d.leftOn)} today={today} rate={rate} takesMoney={hasPermission(user, 'receivables.manage')} /><BackButton id={d.id} />{taking.length > 0 && <DriverButton id={d.id} driverId={d.driverId ?? ''} drivers={taking} />}</>}
      {d.status !== 'VOID' && <PrintSheet><Paper kind="salesDelivery" company={company} customer={{ ...customer, addresses: [] }} say={theirs} title={theirs.t('deliveries.slip')} number={d.number} days={[[theirs.t('common.date'), d.leftOn], [theirs.t('orders.order'), d.order.number], ...(d.driver ? [[theirs.t('deliveries.driver'), d.driver.name] as [string, string]] : [])]}>
        {d.address && <p>{theirs.t('orders.address')}: <bdi>{d.address}</bdi></p>}{goods(theirs)}{d.note && <p><bdi>{d.note}</bdi></p>}<p>{theirs.t('deliveries.received')}: {'_'.repeat(28)} {theirs.t('deliveries.signature')}: {'_'.repeat(28)}</p></Paper></PrintSheet>}</>
  return <RecordPage title={<><h1>{t('deliveries.delivery')} <span className="ltr">{d.number}</span></h1><span className={DELIVERY_PILL[d.status]}>{t(`deliveries.status.${d.status}`)}</span></>} sub={<><bdi>{customer.name}</bdi></>} actions={actions} steps={stepsOf([{ at: 'OUT', label: t('deliveries.status.OUT') }, { at: 'DELIVERED', label: t('deliveries.status.DELIVERED') }], d.status, d.status === 'BACK' || d.status === 'VOID' ? { label: t(`deliveries.status.${d.status}`), reached: d.status === 'VOID' ? 'DELIVERED' : 'OUT' } : undefined)} about={[{ entity: 'SalesDelivery', id: d.id }]} shortcuts={[hasPermission(user, 'orders.view') && { label: t('orders.order'), value: <span className="ltr">{d.order.number}</span>, href: `/admin/orders/${d.orderId}` }, d.invoice && hasPermission(user, 'receivables.view') && { label: t('invoices.invoice'), value: <span className="ltr">{d.invoice.number}</span>, href: `/admin/invoices/${d.invoice.id}` }]}>    {d.driverCash && d.status === 'DELIVERED' && <p className="note">{t('deliveries.driverCash', { amount: formatMoney(d.driverCash, locale) })}</p>}
    {d.problem && <p className="note note-bad"><bdi>{d.problem}</bdi></p>}
    <section className="card"><dl className="facts"><div><dt>{t('orders.order')}</dt><dd>{hasPermission(user, 'orders.view') ? <Link className="ltr" href={`/admin/orders/${d.orderId}`}>{d.order.number}</Link> : <span className="ltr">{d.order.number}</span>}</dd></div><div><dt>{t('deliveries.day')}</dt><dd>{formatDay(d.leftOn, locale)}</dd></div>{d.doneAt && <div><dt>{t(d.status === 'BACK' ? 'deliveries.back' : 'deliveries.arrived')}</dt><dd>{formatDateTime(d.doneAt, locale, company.timeZone)}</dd></div>}<div><dt>{t('deliveries.driver')}</dt><dd>{d.driver ? <bdi>{d.driver.name}</bdi> : t('deliveries.noDriver')}</dd></div>{d.order.location && <div><dt>{t('invoices.from')}</dt><dd><bdi>{d.order.location.name}</bdi></dd></div>}{d.order.deliveryType && <div><dt>{t('deliveryTypes.one')}</dt><dd><bdi>{d.order.deliveryType.name}</bdi></dd></div>}{d.address && <div><dt>{t('orders.address')}</dt><dd><bdi>{d.address}</bdi></dd></div>}{customer.phone && <div><dt>{t('common.phone')}</dt><dd><a className="ltr" href={`tel:${customer.phone}`}>{customer.phone}</a></dd></div>}{d.note && <div><dt>{t('deliveries.note')}</dt><dd><bdi>{d.note}</bdi></dd></div>}<div><dt>{t('deliveries.amount')}</dt><dd>{formatMoney(d.total, locale)}</dd></div>{d.invoice && <div><dt>{t('invoices.invoice')}</dt><dd>{hasPermission(user, 'receivables.view') ? <Link className="ltr" href={`/admin/invoices/${d.invoice.id}`}>{d.invoice.number}</Link> : <span className="ltr">{d.invoice.number}</span>}</dd></div>}</dl>
      <div className="table-wrap">{goods(say)}</div></section>  </RecordPage>
}
