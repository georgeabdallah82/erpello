import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { LinkButton } from '@/components/link-button'
import { sayTo } from '@/components/paper'
import { InvoicePaper } from '@/components/papers'
import { linkOf } from '@/lib/links-server'
import { triesOn } from '@/lib/online-payments'
import { CheckPayment } from '../online'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { BILL_PILL, daysLate } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { type ReceiveMethod } from '@/lib/receivables'
import { invoicePage, lastRate } from '@/lib/receivables-server'
import { unitKey } from '@/lib/stock'
import { SellerButton } from '@/components/seller'
import { creditOf, sellers } from '@/lib/salespeople-server'
import { VoidButton } from '../../bills/actions'
import { CreditButton, ReceiveButton } from '../actions'
import { Lines, Totals } from '../parts'
import { RecordPage } from '@/components/record'
import { stepsOf } from '@/lib/steps'
import { sees } from '@/lib/auth'

export async function generateMetadata() { return { title: (await getI18n()).t('invoices.invoice') } }
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('receivables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, [x, today, rate, company] = await Promise.all([invoicePage(id), companyToday(), lastRate(), getCompanyProfile()])
  if (!x) notFound()
  const delivery = await db.salesDelivery.findUnique({ where: { invoiceId: id }, select: { id: true, number: true, order: { select: { id: true, number: true } } } })
  const { invoice, customer, status } = x, canEdit = hasPermission(user, 'receivables.manage') && !invoice.voidedAt, left = invoice.voidedAt ? 0 : invoice.total - x.paid, late = left ? daysLate(day(invoice.dueOn), today) : 0, debit = invoice.kind === 'DEBIT_NOTE', money = (n: number) => formatMoney(n, locale), say = { t, locale }, vat = invoice.vatAmount > 0
  // What the credit notes and the payments that name it come to; the rest was paid from other money.
  const credited = invoice.creditNotes.reduce((n, c) => n + c.total, 0), elsewhere = x.paid - Math.min(invoice.total, credited + x.payments.filter(p => !p.voidedAt).reduce((n, p) => n - p.amount, 0))
  const [credit, people] = await Promise.all([creditOf({ invoiceId: id }), hasPermission(user, 'salespeople.manage') && !invoice.voidedAt ? sellers() : []])
  const theirs = sayTo(customer), [link, tries] = await Promise.all([canEdit ? linkOf('invoice', id) : null, triesOn(id)])
  const seesOrders = hasPermission(user, 'orders.view'), about = [{ entity: 'CustomerInvoice', id: invoice.id }, ...invoice.creditNotes.map(c => ({ entity: 'CreditNote', id: c.id, href: `/admin/credit-notes/${c.id}` })), ...x.payments.map(p => ({ entity: 'CustomerAccountEntry', id: p.id, href: `/admin/receipts/${p.id}` }))]
  const actions = <>{canEdit && <>{left > 0 && <ReceiveButton customer={{ id: customer.id, name: customer.name }} owed={x.balance.owed} invoice={{ id: invoice.id, number: invoice.number, left }} today={today} rate={rate} />}
        {x.left.total > 0 && <CreditButton invoice={{ id: invoice.id, left: x.left.total, vatIncluded: invoice.vatIncluded, spare: x.balance.ahead - x.balance.owed }} place={x.location} lines={x.lines.map(l => ({ id: l.id, description: l.description, quantity: l.quantity, total: l.total, vatAmount: l.vatAmount, left: l.left, measure: l.measure, stock: !!l.productId, out: l.productId ? x.out.get(unitKey({ productId: l.productId, variantId: l.variantId })) ?? [] : [] }))} />}
{!debit && sees(user, 'debitNotes') && <Link className="btn" href={`/admin/invoices/new?kind=debit&invoice=${invoice.id}`}>{t('debits.note')}</Link>}</>}
      {!invoice.voidedAt && <PrintSheet><InvoicePaper company={company} x={x} /></PrintSheet>}
        {link && <LinkButton link={link} message={theirs.t('share.msg.invoice', { name: customer.name, number: invoice.number, amount: formatMoney(left || invoice.total, theirs.locale), company: company.name })} whatsapp={customer.phoneKey ?? ''} />}
        {canEdit && <>{!invoice.creditNotes.length && <VoidButton url={`/api/admin/invoices/${invoice.id}`} name={invoice.number} body={t(delivery ? 'invoices.void.delivery' : x.location ? 'invoices.void.stock' : 'invoices.void.body')} />}</>}</>
  return <RecordPage title={<><h1>{t(debit ? 'debits.note' : 'invoices.invoice')} <span className="ltr">{invoice.number}</span></h1><span className={BILL_PILL[status]}>{t(`bills.status.${status}`)}</span></>} sub={<><Link href={`/admin/receivables/${customer.id}`}><bdi>{customer.name}</bdi></Link></>} actions={actions} steps={stepsOf([{ at: 'ISSUED', label: t('steps.issued') }, { at: 'OPEN', label: t('bills.status.OPEN'), only: true }, { at: 'PART_PAID', label: t('bills.status.PART_PAID'), only: true }, { at: 'PAID', label: t('bills.status.PAID') }], status, invoice.voidedAt ? { label: t('bills.status.VOID') } : undefined)} about={about} shortcuts={[x.forInvoice && { label: t('invoices.invoice'), value: <span className="ltr">{x.forInvoice.number}</span>, href: `/admin/invoices/${x.forInvoice.id}` }, x.debits.length > 0 && { label: t('page.debits'), value: x.debits.length, href: '#debits' }, delivery && seesOrders && { label: t('orders.order'), value: <span className="ltr">{delivery.order.number}</span>, href: `/admin/orders/${delivery.order.id}` }, delivery && hasPermission(user, 'fulfillments.view') && { label: t('deliveries.delivery'), value: <span className="ltr">{delivery.number}</span>, href: `/admin/deliveries/${delivery.id}` }, invoice.creditNotes.length > 0 && { label: t('credits.title'), value: invoice.creditNotes.length, href: '#credits' }, x.payments.length > 0 && { label: t('bills.payments'), value: x.payments.length, href: '#payments' }, !invoice.voidedAt && { label: t('invoices.left'), value: money(left) }]}>    {invoice.voidedAt && <p className="note note-bad">{t('bills.voided', { reason: invoice.voidReason ?? '' })}</p>}
    <section className="card"><dl className="facts"><div><dt>{t('invoices.issued')}</dt><dd>{formatDay(invoice.issuedOn, locale)}</dd></div><div><dt>{t('bills.due')}</dt><dd>{formatDay(invoice.dueOn, locale)}{late > 0 && <> <span className="pill pill-bad">{t('bills.late', { days: late })}</span></>}</dd></div>{invoice.reference && <div><dt>{t('invoices.reference')}</dt><dd><bdi>{invoice.reference}</bdi></dd></div>}{(credit || people.length > 0) && <div><dt>{t('people.one')}</dt><dd>{credit ? <bdi>{credit.salesperson.name}</bdi> : t('people.nobody')}{people.length > 0 && <> <SellerButton of={{ invoiceId: id }} now={credit?.salesperson.id ?? ''} people={people} /></>}</dd></div>}{x.location && <div><dt>{t('invoices.from')}</dt><dd><bdi>{x.location}</bdi></dd></div>}{delivery && <div><dt>{t('orders.order')}</dt><dd>{hasPermission(user, 'orders.view') ? <Link className="ltr" href={`/admin/orders/${delivery.order.id}`}>{delivery.order.number}</Link> : <span className="ltr">{delivery.order.number}</span>} <span className="muted ltr">{delivery.number}</span></dd></div>}{x.forInvoice && <div><dt>{t('credits.for')}</dt><dd><Link className="ltr" href={`/admin/invoices/${x.forInvoice.id}`}>{x.forInvoice.number}</Link></dd></div>}{invoice.notes && <div><dt>{t(debit ? 'bills.why' : 'invoices.notes')}</dt><dd><bdi>{invoice.notes}</bdi></dd></div>}</dl>
      <div className="table-wrap"><Lines lines={x.lines} say={say} vat={vat} /></div>
      <Totals total={invoice.total} vat={invoice.vatAmount} vatBps={invoice.vatBps} lines={x.lines} included={invoice.vatIncluded} rate={invoice.lbpRate} say={say}>{!invoice.voidedAt && <>{credited > 0 && <div><dt>{t('credits.title')}</dt><dd>{money(credited)}</dd></div>}<div><dt>{t('invoices.paid')}</dt><dd>{money(x.paid - credited)}</dd></div><div><dt>{t('invoices.left')}</dt><dd>{money(left)}</dd></div></>}</Totals></section>
    {(x.payments.length > 0 || elsewhere > 0) && <section className="card" id="payments"><h2>{t('bills.payments')}</h2>{x.payments.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t('bills.payment')}</th><th>{t('common.date')}</th><th>{t('bills.method')}</th><th className="num">{t('bills.amount')}</th>{canEdit && <th aria-label={t('bills.void')} />}</tr></thead><tbody>{x.payments.map(p => <tr key={p.id} className={p.voidedAt ? 'voided' : undefined}><td><Link className="ltr" href={`/admin/receipts/${p.id}`}>{p.number}</Link>{p.reference && <div className="muted"><bdi>{p.reference}</bdi></div>}</td><td>{formatDay(p.onDay, locale)}</td><td>{t(`bills.method.${p.method as ReceiveMethod}`)}{p.voidedAt && <div className="muted">{t('bills.voided', { reason: p.voidReason ?? '' })}</div>}</td><td className="num"><span className="amount">{money(-p.amount)}</span></td>{canEdit && <td className="actions">{!p.voidedAt && <VoidButton url={`/api/admin/customer-payments/${p.id}`} name={p.number ?? ''} body={t('bills.void.payment')} />}</td>}</tr>)}</tbody></table></div>}{elsewhere > 0 && <p className="muted">{t('invoices.elsewhere', { amount: money(elsewhere) })}</p>}</section>}
    {tries.length > 0 && <section className="card" id="online"><h2>{t('online.title')}</h2><div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('receive.reference')}</th><th>{t('common.status')}</th><th className="num">{t('bills.amount')}</th><th aria-label={t('online.check')} /></tr></thead><tbody>{tries.map(p => <tr key={p.id}><td>{formatDateTime(p.createdAt, locale, company.timeZone)}</td><td><span className="ltr">{p.gatewayRef}</span></td><td><span className={p.status === 'paid' ? 'pill pill-ok' : p.status === 'review' ? 'pill pill-bad' : 'pill'}>{t(`online.status.${p.status as 'paid'}`)}</span>{p.reviewReason && <div className="muted ltr">{p.reviewReason}</div>}</td><td className="num">{money(p.amount)}</td><td className="actions">{canEdit && !['paid', 'test'].includes(p.status) && <CheckPayment invoice={invoice.id} gatewayRef={p.gatewayRef} />}</td></tr>)}</tbody></table></div>{tries.some(p => p.status === 'review') && <p className="note">{t('online.review.body')}</p>}</section>}
    {invoice.creditNotes.length > 0 && <section className="card" id="credits"><h2>{t('credits.title')}</h2><div className="table-wrap"><table><thead><tr><th>{t('credits.note')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('credits.payout')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{invoice.creditNotes.map(c => <tr key={c.id}><td><Link className="ltr" href={`/admin/credit-notes/${c.id}`}>{c.number}</Link></td><td>{formatDay(c.issuedOn, locale)}</td><td><bdi>{c.reason}</bdi></td><td className="num">{c.payoutAmount ? money(c.payoutAmount) : '–'}</td><td className="num">{money(c.total)}</td></tr>)}</tbody></table></div></section>}
    {x.debits.length > 0 && <section className="card" id="debits"><h2>{t('page.debits')}</h2><div className="table-wrap"><table><thead><tr><th>{t('debits.note')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{x.debits.map(d => <tr key={d.id} className={d.voidedAt ? 'voided' : undefined}><td><Link className="ltr" href={`/admin/invoices/${d.id}`}>{d.number}</Link></td><td>{formatDay(d.issuedOn, locale)}</td><td><bdi>{d.notes}</bdi></td><td className="num"><span className="amount">{money(d.total)}</span></td></tr>)}</tbody></table></div></section>}
  </RecordPage>
}
