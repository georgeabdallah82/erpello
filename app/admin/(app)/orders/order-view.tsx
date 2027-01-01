import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { LinkButton } from '@/components/link-button'
import { sayTo } from '@/components/paper'
import { OrderPaper } from '@/components/papers'
import { linkOf } from '@/lib/links-server'
import { PrintSheet } from '@/components/print-sheet'
import { Progress, RecordPage } from '@/components/record'
import { day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { DELIVERY_PILL, ORDER_PILL, QUOTE_PILL, type DeliveryStatus, type OrderKind, type OrderState, type QuoteState } from '@/lib/orders'
import { driverList, orderPage } from '@/lib/orders-server'
import { packText } from '@/lib/packs'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { lastRate, paidOf } from '@/lib/receivables-server'
import { numberedOf } from '@/lib/serials-server'
import { stepsOf } from '@/lib/steps'
import { Lines, Totals } from '../invoices/parts'
import { ArrivedButton, EndButton, OrderButton, SendButton } from './actions'
import { sees } from '@/lib/auth'

// One quote, or one order with what was sent of it.
export async function OrderView({ kind, id }: { kind: OrderKind; id: string }) {
  const user = await pageUser('orders.view')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, quote = kind === 'QUOTE', x = await orderPage(kind, id)
  if (!x) notFound()
  const { order, lines, state, late, today } = x, customer = order.customer, live = ['DRAFT', 'OPEN'].includes(order.status), canEdit = hasPermission(user, 'orders.manage') && live, canSend = hasPermission(user, 'fulfillments.manage'), money = hasPermission(user, 'receivables.manage'), seesInvoices = hasPermission(user, 'receivables.view'), seesDeliveries = hasPermission(user, 'fulfillments.view')
  const away = lines.some(l => l.away), some = lines.some(l => l.delivered), short = lines.some(l => l.short), toGo = order.status === 'OPEN' && lines.some(l => l.left > 0), vat = order.vatAmount > 0, amount = (n: number) => formatMoney(n, locale), base = quote ? '/admin/quotes' : '/admin/orders'
  const [company, drivers, rate] = await Promise.all([getCompanyProfile(), canSend && !quote ? driverList() : [], canSend && !quote ? lastRate() : null]), count = (l: typeof lines[number], n: number) => (n ? <bdi>{l.packSize && n % l.packSize === 0 ? packText(n, l, t) : qty(t, n, l.measure)}</bdi> : '–')
  const theirs = sayTo(customer), link = quote && sees(user, 'quotes') && hasPermission(user, 'orders.manage') && state !== 'CANCELLED' ? await linkOf('quote', id) : null
  const track = !quote && order.status !== 'DRAFT' && order.status !== 'CANCELLED'
  const invoices = order.deliveries.flatMap(d => (d.invoice && d.status === 'DELIVERED' ? [d.invoice] : [])), billed = invoices.reduce((n, i) => n + i.total, 0), paid = seesInvoices ? [...(await paidOf(customer.id, invoices.map(i => i.id))).values()].reduce((n, p) => n + p, 0) : 0
  const settled = invoices.length > 0 && paid >= billed, at = (s: OrderState) => t(`orders.state.${s}`)
  const steps = quote ? stepsOf([{ at: 'OPEN', label: t('quotes.state.OPEN') }, { at: 'ACCEPTED', label: t('quotes.state.ACCEPTED') }], state, ['OPEN', 'ACCEPTED'].includes(state) ? undefined : { label: t(`quotes.state.${state as QuoteState}`), reached: 'OPEN' })
    : stepsOf([...(order.quote ? [{ at: 'QUOTE', label: t('quotes.quote') }] : []), { at: 'DRAFT', label: at('DRAFT') }, { at: 'OPEN', label: at('OPEN') }, { at: 'OUT', label: at('OUT'), only: true }, { at: 'PART', label: at('PART'), only: true }, state === 'CLOSED' ? { at: 'CLOSED', label: at('CLOSED') } : { at: 'DONE', label: at('DONE') }, ...(seesInvoices ? [{ at: 'PAID', label: t('bills.status.PAID') }] : [])], settled && seesInvoices && ['DONE', 'CLOSED'].includes(state) ? 'PAID' : state, state === 'CANCELLED' ? { label: at('CANCELLED'), reached: 'DRAFT' } : undefined)
  const numbered = await numberedOf(lines.flatMap(l => l.productId ?? []))
  const about = [{ entity: 'SalesOrder', id: order.id }, ...(order.quote ? [{ entity: 'SalesOrder', id: order.quote.id, href: `/admin/quotes/${order.quote.id}` }] : []), ...(order.order ? [{ entity: 'SalesOrder', id: order.order.id, href: `/admin/orders/${order.order.id}` }] : []), ...(seesDeliveries ? order.deliveries.map(d => ({ entity: 'SalesDelivery', id: d.id, href: `/admin/deliveries/${d.id}` })) : []), ...(seesInvoices ? order.deliveries.flatMap(d => (d.invoice ? [{ entity: 'CustomerInvoice', id: d.invoice.id, href: `/admin/invoices/${d.invoice.id}` }] : [])) : [])]
  const name = <><h1>{t(quote ? 'quotes.quote' : 'orders.order')} <span className="ltr">{order.number}</span></h1>{quote ? <span className={QUOTE_PILL[state as QuoteState]}>{t(`quotes.state.${state as QuoteState}`)}</span> : <span className={ORDER_PILL[state as OrderState]}>{t(`orders.state.${state as OrderState}`)}</span>}{!quote && late && <span className="pill pill-bad">{t('orders.late')}</span>}</>
  const sub = <>{hasPermission(user, 'customers.view') ? <Link href={`/admin/customers/${customer.id}`}><bdi>{customer.name}</bdi></Link> : <bdi>{customer.name}</bdi>}</>
  const actions = <>{!quote && toGo && canSend && <SendButton orderId={order.id} vatIncluded={order.vatIncluded} address={order.address ?? ''} drivers={drivers.filter(d => d.active)} today={today} rate={rate} takesMoney={money} lines={lines.map(l => ({ id: l.id, description: l.description, measure: l.measure, packName: l.packName, packSize: l.packSize, quantity: l.quantity, delivered: l.delivered, left: l.left, held: Math.min(l.held, l.left), total: l.total, vatAmount: l.vatAmount, shelf: l.productId && order.locationId && numbered.has(l.productId) ? { productId: l.productId, variantId: l.variantId, locationId: order.locationId } : null }))} />}
      {canEdit && <>{order.status === 'DRAFT' && <OrderButton id={order.id} action="confirm" overLimit={money} main />}{quote && <><OrderButton id={order.id} action="accept" main /><EndButton id={order.id} kind={kind} decline /></>}{!away && <Link className="btn" href={`${base}/${order.id}/edit`}>{t('common.edit')}</Link>}</>}
      {state !== 'CANCELLED' && <PrintSheet><OrderPaper company={company} order={order} /></PrintSheet>}
      {link && <LinkButton link={link} message={theirs.t('share.msg.quote', { name: customer.name, number: order.number, amount: formatMoney(order.total, theirs.locale), company: company.name })} whatsapp={customer.phoneKey ?? ''} />}
      {canEdit && !away && <EndButton id={order.id} kind={kind} rest={some} />}</>
  return <RecordPage title={name} sub={sub} actions={actions} steps={steps} about={about} shortcuts={[order.quote && { label: t('orders.fromQuote'), value: <span className="ltr">{order.quote.number}</span>, href: `/admin/quotes/${order.quote.id}` }, order.order && { label: t('orders.order'), value: <span className="ltr">{order.order.number}</span>, href: `/admin/orders/${order.order.id}` }, track && { label: t('page.deliveries'), value: order.deliveries.length, href: '#deliveries' }, track && seesInvoices && { label: t('page.invoices'), value: invoices.length, href: invoices.length === 1 ? `/admin/invoices/${invoices[0].id}` : '#deliveries' }, track && seesInvoices && { label: t('bills.paid'), value: amount(paid) }, { label: t('purchases.total'), value: amount(order.total) }]}>
    {order.answeredBy && <p className="note">{t(order.status === 'DECLINED' ? 'quotes.declinedBy' : 'quotes.acceptedBy', { name: order.answeredBy })}</p>}
    {order.endReason && <p className="note">{t('orders.ended', { reason: order.endReason })}</p>}
    {state === 'EXPIRED' && <p className="note">{t('quotes.expired')}</p>}
    {quote && order.order && <p className="note">{t('quotes.accept.done')} <Link className="ltr" href={`/admin/orders/${order.order.id}`}>{order.order.number}</Link></p>}
    {short && <div className="note row spread"><span>{t('orders.short.body')}</span>{canEdit && <OrderButton id={order.id} action="hold" />}</div>}
    <section className="card"><dl className="facts"><div><dt>{t(quote ? 'quotes.date' : 'orders.date')}</dt><dd>{formatDay(order.orderedOn, locale)}</dd></div>{order.wantedOn && <div><dt>{t(quote ? 'quotes.until' : 'orders.wanted')}</dt><dd>{formatDay(order.wantedOn, locale)}</dd></div>}{order.reference && <div><dt>{t('invoices.reference')}</dt><dd><bdi>{order.reference}</bdi></dd></div>}{order.salesperson && <div><dt>{t('people.one')}</dt><dd><bdi>{order.salesperson.name}</bdi></dd></div>}{!quote && order.location && <div><dt>{t('invoices.from')}</dt><dd><bdi>{order.location.name}</bdi></dd></div>}{order.deliveryType && <div><dt>{t('deliveryTypes.one')}</dt><dd><bdi>{order.deliveryType.name}</bdi></dd></div>}{order.address && <div><dt>{t('orders.address')}</dt><dd><bdi>{order.address}</bdi></dd></div>}{order.quote && <div><dt>{t('orders.fromQuote')}</dt><dd><Link className="ltr" href={`/admin/quotes/${order.quote.id}`}>{order.quote.number}</Link></dd></div>}{order.notes && <div><dt>{t('invoices.notes')}</dt><dd><bdi>{order.notes}</bdi></dd></div>}</dl>
      <div className="table-wrap"><Lines lines={order.lines} say={say} vat={vat} /></div><Totals total={order.total} vat={order.vatAmount} vatBps={order.vatBps} lines={order.lines} included={order.vatIncluded} rate={null} say={say} /></section>
    {track && <section className="card" id="deliveries"><h2>{t('page.deliveries')}</h2><div className="table-wrap"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('orders.delivered')}</th><th className="num">{t('orders.away')}</th><th className="num">{t('orders.held')}</th><th className="num">{t('orders.missing')}</th></tr></thead><tbody>{lines.map(l => <tr key={l.id}><td><bdi>{l.description}</bdi></td><td className="num">{count(l, l.quantity)}</td><td className="num">{count(l, l.delivered)}<Progress of={l.quantity} done={l.delivered} /></td><td className="num">{count(l, l.away)}</td><td className="num">{l.stock ? count(l, l.held) : '–'}</td><td className="num">{l.short ? <strong className="bad">{count(l, l.short)}</strong> : '–'}</td></tr>)}</tbody></table></div>
      {order.deliveries.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t('deliveries.delivery')}</th><th>{t('common.date')}</th><th>{t('deliveries.driver')}</th><th>{t('invoices.invoice')}</th><th>{t('common.status')}</th><th aria-label={t('deliveries.arrived')} /></tr></thead><tbody>{order.deliveries.map(d => <tr key={d.id}><td>{seesDeliveries ? <Link className="ltr" href={`/admin/deliveries/${d.id}`}>{d.number}</Link> : <span className="ltr">{d.number}</span>}{d.problem && <div className="muted"><bdi>{d.problem}</bdi></div>}</td><td>{formatDay(d.leftOn, locale)}</td><td>{d.driver ? <bdi>{d.driver.name}</bdi> : '–'}</td>
        <td>{d.invoice ? <>{seesInvoices ? <Link className="ltr" href={`/admin/invoices/${d.invoice.id}`}>{d.invoice.number}</Link> : <span className="ltr">{d.invoice.number}</span>} <span className="muted">{amount(d.invoice.total)}</span></> : '–'}</td><td><span className={DELIVERY_PILL[d.status as DeliveryStatus]}>{t(`deliveries.status.${d.status as DeliveryStatus}`)}</span></td><td className="actions">{d.status === 'OUT' && canSend && <ArrivedButton small id={d.id} number={d.number} total={x.worth.get(d.id)!} leftOn={day(d.leftOn)} today={today} rate={rate} takesMoney={money} />}</td></tr>)}</tbody></table></div>}</section>}
  </RecordPage>
}
