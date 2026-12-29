import { Lines, Totals } from '@/app/admin/(app)/invoices/parts'
import { Paper, sayTo, type Own } from '@/components/paper'
import type { getCompanyProfile } from '@/lib/company/profile'
import { formatMoney } from '@/lib/money'
import type { orderPage } from '@/lib/orders-server'
import type { invoicePage } from '@/lib/receivables-server'

// The documents a customer gets, the same on staff's printer and on the customer's own link. In the customer's language.
type Company = Awaited<ReturnType<typeof getCompanyProfile>>
export function InvoicePaper({ company, x, logo, own }: { own?: Own; company: Company; x: NonNullable<Awaited<ReturnType<typeof invoicePage>>>; logo?: string }) {
  const { invoice, customer } = x, say = sayTo(customer), { t, locale } = say, vat = invoice.vatAmount > 0, credited = invoice.creditNotes.reduce((n, c) => n + c.total, 0), left = invoice.voidedAt ? 0 : invoice.total - x.paid
  const debit = invoice.kind === 'DEBIT_NOTE'
  return <Paper kind={debit ? 'debitNote' : 'customerInvoice'} company={company} logo={logo} own={own} customer={customer} say={say} title={t(debit ? 'debits.note' : vat ? 'invoices.taxInvoice' : 'invoices.invoice')} number={invoice.number} days={[[t('invoices.issued'), invoice.issuedOn], [t('bills.due'), invoice.dueOn], ...(x.forInvoice ? [[t('credits.for'), x.forInvoice.number] as [string, string]] : [])]} note={company.invoiceNote}>
    <div className="table-wrap"><Lines lines={invoice.lines} say={say} vat={vat} /></div>{vat && <p>{t(invoice.vatIncluded ? 'invoices.withVat' : 'invoices.plusVat')}</p>}
    <Totals total={invoice.total} vat={invoice.vatAmount} vatBps={invoice.vatBps} lines={invoice.lines} included={invoice.vatIncluded} rate={invoice.lbpRate} say={say}>{x.paid > 0 && <>{credited > 0 && <div><dt>{t('credits.title')}</dt><dd>{formatMoney(credited, locale)}</dd></div>}{x.paid > credited && <div><dt>{t('invoices.paid')}</dt><dd>{formatMoney(x.paid - credited, locale)}</dd></div>}<div><dt>{t('invoices.left')}</dt><dd>{formatMoney(left, locale)}</dd></div></>}</Totals>{invoice.notes && <p><bdi>{invoice.notes}</bdi></p>}</Paper>
}
export function OrderPaper({ company, order, logo, own }: { own?: Own; company: Company; order: NonNullable<Awaited<ReturnType<typeof orderPage>>>['order']; logo?: string }) {
  const say = sayTo(order.customer), { t } = say, vat = order.vatAmount > 0, quote = order.kind === 'QUOTE'
  return <Paper kind={quote ? 'salesQuote' : 'salesOrder'} company={company} logo={logo} own={own} customer={order.customer} say={say} title={t(quote ? 'quotes.quote' : 'orders.confirmation')} number={order.number} days={[[t(quote ? 'quotes.date' : 'orders.date'), order.orderedOn], ...(order.wantedOn ? [[t(quote ? 'quotes.until' : 'orders.wanted'), order.wantedOn] as [string, Date]] : []), ...(order.reference ? [[t('invoices.reference'), order.reference] as [string, string]] : [])]} note={company.invoiceNote}>
    {order.deliveryType && <p>{t('deliveryTypes.one')}: <bdi>{order.deliveryType.name}</bdi></p>}{order.address && !quote && <p>{t('orders.address')}: <bdi>{order.address}</bdi></p>}<div className="table-wrap"><Lines lines={order.lines} say={say} vat={vat} /></div>{vat && <p>{t(order.vatIncluded ? 'invoices.withVat' : 'invoices.plusVat')}</p>}<Totals total={order.total} vat={order.vatAmount} vatBps={order.vatBps} lines={order.lines} included={order.vatIncluded} rate={null} say={say} />{order.notes && <p><bdi>{order.notes}</bdi></p>}</Paper>
}
