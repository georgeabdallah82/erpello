import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { companyToday, day } from '@/lib/batches'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { landedOf } from '@/lib/landed-server'
import { packText, priceEach } from '@/lib/packs'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { BILL_PILL, daysLate, type PaymentMethod } from '@/lib/payables'
import { billPage } from '@/lib/payables-server'
import { hasPermission } from '@/lib/permissions'
import { PayButton, ReturnGoods, VoidButton } from '../actions'

export async function generateMetadata() { return { title: (await getI18n()).t('bills.bill') } }
export default async function BillPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('payables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, [x, today] = await Promise.all([billPage(id), companyToday()])
  if (!x) notFound()
  const landed = x.bill.landedBy ? await landedOf(x.bill) : null, orders = hasPermission(user, 'purchaseOrders.view')
  const { bill, supplier } = x, canEdit = hasPermission(user, 'payables.manage') && !bill.voidedAt, left = bill.voidedAt ? 0 : bill.total - x.paid, late = left ? daysLate(day(bill.dueOn), today) : 0, money = (n: number) => formatMoney(n, locale)
  // Paid from money that named no bill, or another one.
  const elsewhere = x.paid - Math.min(bill.total, x.payments.filter(p => !p.voidedAt).reduce((n, p) => n + p.amount, 0)), lines = x.lines.map(l => ({ id: l.id, description: l.description, unitCost: l.unitCost, quantity: l.quantity, total: l.total, left: l.left }))
  return <><div className="page-head"><div><h1>{t('bills.bill')} <span className="ltr">{bill.number}</span></h1><p><Link href={`/admin/payables/${supplier.id}`}><bdi>{supplier.name}</bdi></Link></p></div><span className={BILL_PILL[x.status]}>{t(`bills.status.${x.status}`)}</span></div>
    {bill.voidedAt && <p className="note note-bad">{t('bills.voided', { reason: bill.voidReason ?? '' })}</p>}
    <section className="card"><dl className="facts"><div><dt>{t('bills.issued')}</dt><dd>{formatDay(bill.issuedOn, locale)}</dd></div><div><dt>{t('bills.due')}</dt><dd>{formatDay(bill.dueOn, locale)}{late > 0 && <> <span className="pill pill-bad">{t('bills.late', { days: late })}</span></>}</dd></div>{bill.reference && <div><dt>{t('bills.theirNumber')}</dt><dd><bdi>{bill.reference}</bdi></dd></div>}
      {x.order && <div><dt>{t('bills.delivery')}</dt><dd>{hasPermission(user, 'purchaseOrders.view') ? <Link href={`/admin/purchase-orders/${x.order.id}`} className="ltr">{`${x.receipt?.number} (${x.order.number})`}</Link> : <span className="ltr">{x.receipt?.number}</span>}</dd></div>}{bill.notes && <div><dt>{t('bills.notes')}</dt><dd><bdi>{bill.notes}</bdi></dd></div>}</dl>
      <div className="table-wrap"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('bills.price')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{x.lines.map(l => <tr key={l.id}><td><bdi>{l.description}</bdi>{l.left < l.quantity && <div className="muted">{t('bills.wentBack', { count: l.quantity - l.left })}</div>}</td><td className="num">{l.packSize ? <><bdi className="packed">{packText(l.quantity, l)}</bdi><div className="muted">{t('packs.pieces', { n: l.quantity })}</div></> : l.quantity}</td><td className="num">{money(l.quantity % (l.packSize ?? 1) ? l.unitCost : priceEach(l))}</td><td className="num">{money(l.total)}</td></tr>)}</tbody></table></div>
      <dl className="totals">{bill.vatAmount > 0 && <div><dt>{t('purchases.vat')}</dt><dd>{money(bill.vatAmount)}</dd></div>}<div><dt>{t('purchases.total')}</dt><dd>{money(bill.total)}</dd></div>{!bill.voidedAt && <><div><dt>{t('bills.paid')}</dt><dd>{money(x.paid)}</dd></div><div><dt>{t('bills.toPay')}</dt><dd>{money(left)}</dd></div></>}</dl>
      {canEdit && <div className="row">{left > 0 && <PayButton supplier={{ id: supplier.id, name: supplier.name }} owed={x.balance.owed} bill={{ id: bill.id, number: bill.number, left }} today={today} />}{!landed && lines.some(l => l.left > 0) && <ReturnGoods bill={{ id: bill.id, total: bill.total, vatAmount: bill.vatAmount, vatReturned: x.vatReturned }} lines={lines} place={bill.receiptId ? x.order!.location!.name : null} />}{!bill.receiptId && !bill.returns.length && <VoidButton url={`/api/admin/bills/${bill.id}`} name={bill.number} body={t(landed ? 'landed.void.body' : 'bills.void.body')} />}</div>}</section>
    {landed && <section className="stack"><h2>{t('landed.items')}</h2>{!bill.voidedAt && <p className="muted">{t(bill.landedBy === 'VALUE' ? 'landed.split.VALUE' : 'landed.split.QUANTITY')}</p>}
      <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('landed.delivery')}</th><th className="num">{t('landed.pieces')}</th><th className="num">{t('landed.part')}</th><th className="num">{t('landed.each')}</th></tr></thead><tbody>{landed.rows.map(r => <tr key={r.id}><td><bdi>{r.name}</bdi>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}<div className="muted"><span className="ltr">{r.sku}</span></div></td><td>{orders ? <Link className="ltr" href={`/admin/purchase-orders/${r.orderId}`}>{r.receipt}</Link> : <span className="ltr">{r.receipt}</span>}</td><td className="num">{r.quantity}</td><td className="num">{money(r.amount)}</td><td className="num">{money(Math.round(r.amount / r.quantity))}</td></tr>)}</tbody></table></div>
      {!bill.voidedAt && <dl className="totals"><div><dt>{t('landed.stocked')}</dt><dd>{money(landed.stocked)}</dd></div><div><dt>{t('landed.gone')}</dt><dd>{money(bill.total - bill.vatAmount - landed.stocked)}</dd></div></dl>}</section>}
    {(x.payments.length > 0 || elsewhere > 0) && <section className="stack"><h2>{t('bills.payments')}</h2>{x.payments.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t('bills.payment')}</th><th>{t('common.date')}</th><th>{t('bills.method')}</th><th className="num">{t('bills.amount')}</th>{canEdit && <th aria-label={t('bills.void')} />}</tr></thead><tbody>{x.payments.map(p => <tr key={p.id} className={p.voidedAt ? 'voided' : undefined}><td><span className="ltr">{p.number}</span>{p.reference && <div className="muted"><bdi>{p.reference}</bdi></div>}</td><td>{formatDay(p.paidOn, locale)}</td><td>{t(`bills.method.${p.method as PaymentMethod | 'RETURN'}`)}{p.voidedAt && <div className="muted">{t('bills.voided', { reason: p.voidReason ?? '' })}</div>}</td><td className="num"><span className="amount">{money(p.amount)}</span></td>{canEdit && <td className="actions">{!p.voidedAt && p.method !== 'RETURN' && <VoidButton url={`/api/admin/supplier-payments/${p.id}`} name={p.number} body={t('bills.void.payment')} />}</td>}</tr>)}</tbody></table></div>}{elsewhere > 0 && <p className="muted">{t('bills.elsewhere', { amount: money(elsewhere) })}</p>}</section>}
    {bill.returns.length > 0 && <section className="stack"><h2>{t('bills.returns')}</h2><div className="table-wrap"><table><thead><tr><th>{t('bills.returnNumber')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('bills.refund')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{bill.returns.map(r => <tr key={r.id}><td><span className="ltr">{r.number}</span></td><td>{formatDay(r.issuedOn, locale)}</td><td><bdi>{r.reason}</bdi></td><td className="num">{money(r.refundAmount)}</td><td className="num">{money(r.total)}</td></tr>)}</tbody></table></div></section>}
  </>
}
