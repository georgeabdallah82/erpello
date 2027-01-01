import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { PrintSheet } from '@/components/print-sheet'
import { Receipt } from '@/components/receipt'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { heldLines } from '@/lib/held-returns-server'
import { getI18n } from '@/lib/i18n/server'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { lbpText } from '@/lib/receivables'
import { sees } from '@/lib/auth'
import type { Way } from '@/lib/till'
import { lateNumber, readChecks } from '@/lib/till-offline'
import { approvers, currentRate, receiptOf, salePage, tillNow } from '@/lib/till-server'
import { Lines, Totals } from '../../../invoices/parts'
import { SellerButton } from '@/components/seller'
import { creditOf, sellers } from '@/lib/salespeople-server'
import { unitKey } from '@/lib/stock'
import { DropHeldButton, ReturnButton } from './return'
import { RecordPage } from '@/components/record'

export async function generateMetadata() { return { title: (await getI18n()).t('till.sale') } }
export default async function SalePage({ params }: { params: Promise<{ id: string }> }) {
  // Also from a customer's statement.
  const user = await pageUser('pos.sell') ?? await pageUser('receivables.view')
  if (!user) return <Denied />
  const say = await getI18n(), { t, locale } = say, { id } = await params, sells = hasPermission(user, 'pos.sell'), [x, slip, rate, managers, { shift }, { timeZone }] = await Promise.all([salePage(id), receiptOf(id, say), currentRate(), approvers(), tillNow(user.id), getCompanyProfile()])
  if (!x || !slip) notFound()
  const { sale, customer, who } = x, money = (n: number) => formatMoney(n, locale), when = (d: Date) => formatDateTime(d, locale, timeZone), checks = readChecks(sale.toCheck), left = x.lines.some(l => l.left > 0) && x.left > 0
  const sellsBy = hasPermission(user, 'salespeople.manage'), [credit, people] = await Promise.all([creditOf({ orderId: id }), sellsBy ? sellers() : []])
  const slips = await Promise.all(x.returns.map(r => receiptOf(id, say, r.id)))
  const held = x.sale.heldReturns[0] ?? null
  const actions = <><PrintSheet label={t('till.print')}><Receipt slip={slip} /></PrintSheet>{sees(user, 'giftReceipts') && <PrintSheet label={t('gift.print')}><Receipt slip={slip} gift /></PrintSheet>}{sells && left && shift && sees(user, 'exchange') && !x.moved.some(p => ['ACCOUNT', 'GIFT_CARD', 'POINTS'].includes(p.method)) && <Link className="btn" href={`/admin/till?exchange=${sale.orderNumber}`}>{t('till.exchange')}</Link>}
      {sells && left && shift && <ReturnButton held={held && { id: held.id, lines: heldLines(held.lines), reason: held.reason, method: held.method }} sale={{ id, vatIncluded: sale.vatIncluded, account: !!customer }} managers={managers} rate={rate} paid={[...new Set(x.moved.filter(p => p.amount > 0).map(p => p.method))]} lines={x.lines.filter(l => l.left > 0).map(l => ({ id: l.id, name: l.name, quantity: l.quantity, totalPrice: l.totalPrice, vatAmount: l.vatAmount, measure: l.measure, left: l.left, goods: !!l.productId, out: l.productId ? x.out.get(unitKey({ productId: l.productId, variantId: l.variantId })) ?? [] : [] }))} />}</>
  return <RecordPage title={<h1>{t('till.sale')} <span className="ltr">{sale.orderNumber}</span></h1>} sub={<>{when(sale.createdAt)}{customer && <> · {hasPermission(user, 'receivables.view') ? <Link href={`/admin/receivables/${customer.id}`}><bdi>{customer.name}</bdi></Link> : <bdi>{customer.name}</bdi>}</>}</>} actions={actions} about={[{ entity: 'Order', id }, ...x.returns.map(r => ({ entity: 'ReturnRequest', id: r.id }))]} shortcuts={[sells && { label: t('till.shift'), value: <span className="ltr">{x.shift.number}</span>, href: `/admin/till/shifts/${x.shift.id}` }, x.returns.length > 0 && { label: t('till.returns'), value: x.returns.length }, { label: t('purchases.total'), value: money(sale.grandTotal) }]}>
    {held && <div className="note row spread"><span>{t('returns.held.note', { time: when(held.createdAt), reason: held.reason })}</span>{sells && <DropHeldButton id={held.id} />}</div>}
    {sale.exchangeOf && <p className="note">{t('exchange.for', { return: sale.exchangeOf.number ?? '', sale: sale.exchangeOf.order.orderNumber })} <Link href={`/admin/till/sales/${sale.exchangeOf.orderId}`}>{t('till.see')}</Link></p>}{x.returns.map(r => r.exchange && <p className="note" key={r.id}>{t('exchange.became', { number: r.exchange.orderNumber })} <Link href={`/admin/till/sales/${r.exchange.id}`}>{t('till.see')}</Link></p>)}
    {sells && left && !shift && <p className="note">{t('till.return.open')}</p>}
    {sale.sentAt && <p className="note">{t('till.late.sent', { time: when(sale.sentAt) })} <span className="ltr">{lateNumber(sale.clientRef!)}</span></p>}{checks.length > 0 && <section className="card"><h2>{t('till.late.check')}</h2><ul className="plain-list">{checks.map((c, i) => <li key={i}>{t(`till.check.${c.what}`, c.vars)}</li>)}</ul></section>}
    <section className="card"><dl className="facts"><div><dt>{t('till.cashier')}</dt><dd><bdi>{who.get(sale.cashierId ?? '')}</bdi></dd></div><div><dt>{t('till.register')}</dt><dd><bdi>{x.shift.register.name}</bdi></dd></div><div><dt>{t('till.shift')}</dt><dd className="ltr">{x.shift.number}</dd></div>{sale.approvedById && <div><dt>{t('till.approvedBy')}</dt><dd><bdi>{who.get(sale.approvedById)}</bdi></dd></div>}{sale.discountReason && <div><dt>{t('reasons.one')}</dt><dd><bdi>{sale.discountReason.name}</bdi>{' '}<span className="muted">{money(sale.givenByHand)}</span></dd></div>}{(credit || people.length > 0) && <div><dt>{t('people.one')}</dt><dd>{credit ? <bdi>{credit.salesperson.name}</bdi> : t('people.nobody')}{sellsBy && people.length > 0 && <> <SellerButton of={{ orderId: id }} now={credit?.salesperson.id ?? ''} people={people} /></>}</dd></div>}{sale.points && <div><dt>{t('points.earned')}</dt><dd className="ltr">{sale.points.points}</dd></div>}</dl>
      <div className="table-wrap"><Lines say={say} vat={sale.taxTotal > 0} lines={x.lines.map(l => ({ ...l, description: l.name, total: l.totalPrice, note: l.promoName && l.promoOff ? `${l.promoName} ${money(-l.promoOff)}` : null }))} /></div>
      {sale.discountTotal > 0 && <p className="muted">{sale.couponCode && <>{t('coupons.inSale', { code: sale.couponCode })}{'. '}</>}{t('till.shared', { amount: money(sale.discountTotal) })}</p>}<Totals total={sale.grandTotal} vat={sale.taxTotal} vatBps={sale.vatBps} lines={sale.items.map(i => ({ ...i, total: i.totalPrice }))} included={sale.vatIncluded} rate={sale.lbpRate} say={say} /></section>
    <section className="card"><h2>{t('bills.payments')}</h2><div className="table-wrap"><table><thead><tr><th>{t('bills.method')}</th><th className="num">{t('till.given')}</th><th className="num">{t('bills.amount')}</th></tr></thead><tbody>{sale.tillPayments.map(p => <tr key={p.id}><td>{p.amount < 0 && <>{t('till.change')}: </>}{t(`till.method.${p.method as Way}`)}</td><td className="num"><span className="ltr">{p.lbp !== null ? lbpText(p.lbp) : money(p.amount)}</span></td><td className="num"><span className="ltr">{money(p.amount)}</span></td></tr>)}</tbody></table></div></section>
    {x.returns.length > 0 && <section className="card"><h2>{t('till.returns')}</h2><div className="table-wrap"><table><thead><tr><th>{t('till.return')}</th><th>{t('common.date')}</th><th>{t('till.what')}</th><th>{t('bills.why')}</th><th>{t('till.cashier')}</th><th className="num">{t('purchases.total')}</th><th aria-label={t('till.print')} /></tr></thead><tbody>{x.returns.map((r, i) => <tr key={r.id}><td className="ltr">{r.number}</td><td>{when(r.createdAt)}</td><td>{r.items.map(b => { const l = x.lines.find(z => z.id === b.orderItemId)!; return <div key={b.id}><bdi>{l.name}</bdi> {`\u00d7 ${qty(t, b.quantity, l.measure)}`}{b.condition === 'DAMAGED' && <span className="muted"> · {t('till.damaged')}</span>}</div> })}</td><td><bdi>{r.reason}</bdi></td><td><bdi>{who.get(r.cashierId ?? '')}</bdi></td><td className="num">{money(r.refundAmount)}<div className="muted">{r.tillPayments.map(p => t(`till.method.${p.method as Way}`)).join(' + ')}</div></td><td className="actions">{slips[i] && <PrintSheet label={t('till.print')} only><Receipt slip={slips[i]!} /></PrintSheet>}</td></tr>)}</tbody></table></div></section>}
  </RecordPage>
}
