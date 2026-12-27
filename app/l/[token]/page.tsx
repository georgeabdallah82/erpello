import type { Metadata } from 'next'
import { cache } from 'react'
import { sayTo } from '@/components/paper'
import { InvoicePaper, OrderPaper } from '@/components/papers'
import { throughLink } from '@/lib/company/link'
import { direction, formatDay, isLocale, messagesFor, translator } from '@/lib/i18n'
import { I18nProvider } from '@/lib/i18n/client'
import { getI18n } from '@/lib/i18n/server'
import { linkPage } from '@/lib/links-server'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { QuoteState } from '@/lib/orders'
import { packText } from '@/lib/packs'
import { DriverButtons, PayButton, PrintButton, QuoteAnswer } from './answers'

// What a customer or a driver sees on their private link. Everything is read for the company the link was signed for, and the page
// speaks its reader's language: the customer's, or for a driver the company's.
type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ ref?: string }> }
const load = cache((token: string, ref: string) => throughLink(token, ['invoice', 'quote', 'driver'], to => linkPage(to, ref)))
const nameOf = (company: { legalName: string | null; nameAr: string | null; name: string }, ar: boolean) => (ar && company.nameAr) || company.name
async function read({ params, searchParams }: Props) { const [{ token }, { ref }] = await Promise.all([params, searchParams]); return { token, page: await load(token, typeof ref === 'string' ? ref.slice(0, 40) : '') } }

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { page } = await read(props)
  return { title: { absolute: page ? nameOf(page.company, false) : (await getI18n()).t('link.dead') }, referrer: 'no-referrer' }
}
export default async function LinkPage(props: Props) {
  const { token, page } = await read(props)
  if (!page) { const { t } = await getI18n(); return <main className="link-page"><section className="card"><h1>{t('link.dead')}</h1><p>{t('link.dead.body')}</p></section></main> }
  const { company } = page, locale = page.kind === 'driver' ? (isLocale(company.language) ? company.language : 'en') : sayTo(page.kind === 'invoice' ? page.x.customer : page.x.order.customer).locale, messages = messagesFor(locale), t = translator(messages), money = (n: number) => formatMoney(n, locale), logo = `/api/link/${token}/logo`
  const frame = (body: React.ReactNode, narrow = false) => <main className={narrow ? 'link-page narrow' : 'link-page'} lang={locale} dir={direction(locale)}><I18nProvider locale={locale} messages={messages}>{body}</I18nProvider></main>

  if (page.kind === 'invoice') {
    const { invoice, paid } = page.x, left = invoice.voidedAt ? 0 : invoice.total - paid, tried = page.tried
    return frame(<>
      <section className="card link-bar"><div><h1>{t(invoice.kind === 'DEBIT_NOTE' ? 'debits.note' : 'invoices.invoice')} <span className="ltr">{invoice.number}</span></h1><p className="muted">{invoice.voidedAt ? t('bills.status.VOID') : left > 0 ? t('link.toPay', { day: formatDay(invoice.dueOn, locale) }) : t('link.settled')}</p>{!invoice.voidedAt && <strong className="link-sum">{money(left > 0 ? left : invoice.total)}</strong>}</div>
        <div className="row">{left > 0 && page.cards && <PayButton token={token} amount={money(left)} />}<PrintButton /></div></section>
      {tried && <p className={tried.status === 'paid' ? 'note note-ok' : tried.status === 'failed' ? 'note note-bad' : 'note'} role="status">{t(`link.paid.${tried.status as 'paid'}`, { amount: money(tried.amount) })}</p>}
      {left > 0 && page.cards?.test && <p className="note">{t('link.test')}</p>}
      {invoice.voidedAt ? <p className="note note-bad">{t('link.voided')}</p> : <div className="card sheet"><InvoicePaper company={company} x={page.x} logo={logo} own={page.own} /></div>}</>)
  }
  if (page.kind === 'quote') {
    const { order } = page.x, state = page.x.state as QuoteState, open = state === 'OPEN'
    return frame(<>
      <section className="card link-bar"><div><h1>{t('quotes.quote')} <span className="ltr">{order.number}</span></h1><p className="muted">{t(`quotes.state.${state}`)}{open && order.wantedOn && <> · {t('link.until', { day: formatDay(order.wantedOn, locale) })}</>}</p><strong className="link-sum">{money(order.total)}</strong></div>
        <div className="row">{open && <QuoteAnswer token={token} version={order.version} />}<PrintButton /></div></section>
      {state === 'ACCEPTED' && <p className="note note-ok">{t('link.accepted')}</p>}{state === 'DECLINED' && <p className="note">{t('link.declined')}</p>}{state === 'EXPIRED' && <p className="note">{t('link.err.expired')}</p>}{state === 'CANCELLED' && <p className="note">{t('link.withdrawn')}</p>}
      <div className="card sheet"><OrderPaper company={company} order={order} logo={logo} own={page.own} /></div></>)
  }
  return frame(<>
    <div><p className="muted"><bdi>{nameOf(company, locale === 'ar')}</bdi></p><h1>{t('link.driver', { name: page.driver.name })}</h1><p>{t('link.driver.count', { count: page.rows.length })}</p></div>
    {page.rows.map(d => <section key={d.id} className="card stack"><div className="row spread"><h2><bdi>{d.customer.name}</bdi></h2><span className="muted ltr">{d.number}</span></div>
      {d.address && <p><bdi>{d.address}</bdi></p>}{d.note && <p className="note"><bdi>{d.note}</bdi></p>}
      <ul className="link-goods">{d.lines.map(l => <li key={l.id}><bdi>{l.description}</bdi><strong><bdi>{l.packSize ? packText(l.quantity, l, t) : qty(t, l.quantity, l.measure)}</bdi></strong></li>)}</ul>
      <div className="row spread"><span>{t('deliveries.amount')}</span><strong>{money(d.total)}</strong></div>
      <div className="row">{d.customer.phone && <a className="btn" href={`tel:${d.customer.phone}`}>{t('link.call')}</a>}{d.address && <a className="btn" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.address)}`}>{t('link.map')}</a>}</div>
      <DriverButtons token={token} id={d.id} number={d.number} /></section>)}</>, true)
}
