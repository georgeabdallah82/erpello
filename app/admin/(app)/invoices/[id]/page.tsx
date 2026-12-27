import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Paper, sayTo } from '@/components/paper'
import { PrintSheet } from '@/components/print-sheet'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { BILL_PILL, daysLate } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { type ReceiveMethod } from '@/lib/receivables'
import { invoicePage, lastRate } from '@/lib/receivables-server'
import { VoidButton } from '../../bills/actions'
import { CreditButton, ReceiveButton } from '../actions'
import { Lines, Totals } from '../parts'

export async function generateMetadata() { return { title: (await getI18n()).t('invoices.invoice') } }
export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('receivables.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, [x, today, rate, company] = await Promise.all([invoicePage(id), companyToday(), lastRate(), getCompanyProfile()])
  if (!x) notFound()
  const delivery = await db.salesDelivery.findUnique({ where: { invoiceId: id }, select: { id: true, number: true, order: { select: { id: true, number: true } } } })
  const { invoice, customer, status } = x, canEdit = hasPermission(user, 'receivables.manage') && !invoice.voidedAt, left = invoice.voidedAt ? 0 : invoice.total - x.paid, late = left ? daysLate(day(invoice.dueOn), today) : 0, money = (n: number) => formatMoney(n, locale), say = { t, locale }, theirs = sayTo(customer), vat = invoice.vatAmount > 0
  // What the credit notes and the payments that name it come to; the rest was paid from other money.
  const credited = invoice.creditNotes.reduce((n, c) => n + c.total, 0), elsewhere = x.paid - Math.min(invoice.total, credited + x.payments.filter(p => !p.voidedAt).reduce((n, p) => n - p.amount, 0))
  return <><div className="page-head"><div><div className="title"><h1>{t('invoices.invoice')} <span className="ltr">{invoice.number}</span></h1><span className={BILL_PILL[status]}>{t(`bills.status.${status}`)}</span></div><p><Link href={`/admin/receivables/${customer.id}`}><bdi>{customer.name}</bdi></Link></p></div><div className="row">
      {canEdit && <>{left > 0 && <ReceiveButton customer={{ id: customer.id, name: customer.name }} owed={x.balance.owed} invoice={{ id: invoice.id, number: invoice.number, left }} today={today} rate={rate} />}
        {x.left.total > 0 && <CreditButton invoice={{ id: invoice.id, left: x.left.total, vatIncluded: invoice.vatIncluded, spare: x.balance.ahead - x.balance.owed }} place={x.location} lines={x.lines.map(l => ({ id: l.id, description: l.description, quantity: l.quantity, total: l.total, vatAmount: l.vatAmount, left: l.left, measure: l.measure, stock: !!l.productId }))} />}
</>}
      {!invoice.voidedAt && <PrintSheet><Paper company={company} customer={customer} say={theirs} title={theirs.t(vat ? 'invoices.taxInvoice' : 'invoices.invoice')} number={invoice.number} days={[[theirs.t('invoices.issued'), invoice.issuedOn], [theirs.t('bills.due'), invoice.dueOn]]} note={company.invoiceNote}>
        <Lines lines={invoice.lines} say={theirs} vat={vat} />{vat && <p>{theirs.t(invoice.vatIncluded ? 'invoices.withVat' : 'invoices.plusVat')}</p>}<Totals total={invoice.total} vat={invoice.vatAmount} vatBps={invoice.vatBps} rate={invoice.lbpRate} say={theirs}>{x.paid > 0 && <>{credited > 0 && <div><dt>{theirs.t('credits.title')}</dt><dd>{formatMoney(credited, theirs.locale)}</dd></div>}{x.paid > credited && <div><dt>{theirs.t('invoices.paid')}</dt><dd>{formatMoney(x.paid - credited, theirs.locale)}</dd></div>}<div><dt>{theirs.t('invoices.left')}</dt><dd>{formatMoney(left, theirs.locale)}</dd></div></>}</Totals>{invoice.notes && <p><bdi>{invoice.notes}</bdi></p>}</Paper></PrintSheet>}
        {canEdit && <>{!invoice.creditNotes.length && <VoidButton url={`/api/admin/invoices/${invoice.id}`} name={invoice.number} body={t(delivery ? 'invoices.void.delivery' : x.location ? 'invoices.void.stock' : 'invoices.void.body')} />}</>}</div></div>
    {invoice.voidedAt && <p className="note note-bad">{t('bills.voided', { reason: invoice.voidReason ?? '' })}</p>}
    <section className="card"><dl className="facts"><div><dt>{t('invoices.issued')}</dt><dd>{formatDay(invoice.issuedOn, locale)}</dd></div><div><dt>{t('bills.due')}</dt><dd>{formatDay(invoice.dueOn, locale)}{late > 0 && <> <span className="pill pill-bad">{t('bills.late', { days: late })}</span></>}</dd></div>{invoice.reference && <div><dt>{t('invoices.reference')}</dt><dd><bdi>{invoice.reference}</bdi></dd></div>}{x.location && <div><dt>{t('invoices.from')}</dt><dd><bdi>{x.location}</bdi></dd></div>}{delivery && <div><dt>{t('orders.order')}</dt><dd>{hasPermission(user, 'orders.view') ? <Link className="ltr" href={`/admin/orders/${delivery.order.id}`}>{delivery.order.number}</Link> : <span className="ltr">{delivery.order.number}</span>} <span className="muted ltr">{delivery.number}</span></dd></div>}{invoice.notes && <div><dt>{t('invoices.notes')}</dt><dd><bdi>{invoice.notes}</bdi></dd></div>}</dl>
      <div className="table-wrap"><Lines lines={x.lines} say={say} vat={vat} /></div>
      <Totals total={invoice.total} vat={invoice.vatAmount} vatBps={invoice.vatBps} rate={invoice.lbpRate} say={say}>{!invoice.voidedAt && <>{credited > 0 && <div><dt>{t('credits.title')}</dt><dd>{money(credited)}</dd></div>}<div><dt>{t('invoices.paid')}</dt><dd>{money(x.paid - credited)}</dd></div><div><dt>{t('invoices.left')}</dt><dd>{money(left)}</dd></div></>}</Totals></section>
    {(x.payments.length > 0 || elsewhere > 0) && <section className="card"><h2>{t('bills.payments')}</h2>{x.payments.length > 0 && <div className="table-wrap"><table><thead><tr><th>{t('bills.payment')}</th><th>{t('common.date')}</th><th>{t('bills.method')}</th><th className="num">{t('bills.amount')}</th>{canEdit && <th aria-label={t('bills.void')} />}</tr></thead><tbody>{x.payments.map(p => <tr key={p.id} className={p.voidedAt ? 'voided' : undefined}><td><Link className="ltr" href={`/admin/receipts/${p.id}`}>{p.number}</Link>{p.reference && <div className="muted"><bdi>{p.reference}</bdi></div>}</td><td>{formatDay(p.onDay, locale)}</td><td>{t(`bills.method.${p.method as ReceiveMethod}`)}{p.voidedAt && <div className="muted">{t('bills.voided', { reason: p.voidReason ?? '' })}</div>}</td><td className="num"><span className="amount">{money(-p.amount)}</span></td>{canEdit && <td className="actions">{!p.voidedAt && <VoidButton url={`/api/admin/customer-payments/${p.id}`} name={p.number ?? ''} body={t('bills.void.payment')} />}</td>}</tr>)}</tbody></table></div>}{elsewhere > 0 && <p className="muted">{t('invoices.elsewhere', { amount: money(elsewhere) })}</p>}</section>}
    {invoice.creditNotes.length > 0 && <section className="card"><h2>{t('credits.title')}</h2><div className="table-wrap"><table><thead><tr><th>{t('credits.note')}</th><th>{t('common.date')}</th><th>{t('bills.why')}</th><th className="num">{t('credits.payout')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{invoice.creditNotes.map(c => <tr key={c.id}><td><Link className="ltr" href={`/admin/credit-notes/${c.id}`}>{c.number}</Link></td><td>{formatDay(c.issuedOn, locale)}</td><td><bdi>{c.reason}</bdi></td><td className="num">{c.payoutAmount ? money(c.payoutAmount) : '–'}</td><td className="num">{money(c.total)}</td></tr>)}</tbody></table></div></section>}
  </>
}
