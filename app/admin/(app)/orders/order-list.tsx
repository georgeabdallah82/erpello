import Link from 'next/link'
import { Board, showsBoard, type Tone } from '@/components/board'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ViewSwitch } from '@/components/view-switch'
import { BOARD_SIZE } from '@/lib/board'
import { companyToday } from '@/lib/batches'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { ORDER_COLUMNS, ORDER_PILL, ORDER_VIEWS, QUOTE_COLUMNS, QUOTE_PILL, QUOTE_VIEWS, type OrderKind, type OrderState, type OrderView, type QuoteState, type QuoteView } from '@/lib/orders'
import { orderList } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'

export type OrderQuery = { view?: string; customer?: string; q?: string; page?: string; as?: string }
const TONES: Partial<Record<OrderView | QuoteView, Tone>> = { open: 'wait', expired: 'bad', accepted: 'ok', waiting: 'soon', ready: 'wait', out: 'wait', done: 'ok' }
// The list of quotes, or of orders.
export async function OrderList({ kind, query }: { kind: OrderKind; query: OrderQuery }) {
  const user = await pageUser('orders.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), quote = kind === 'QUOTE', base = quote ? '/admin/quotes' : '/admin/orders', views: readonly (OrderView | QuoteView)[] = quote ? QUOTE_VIEWS : ORDER_VIEWS, columns: readonly (OrderView | QuoteView)[] = quote ? QUOTE_COLUMNS : ORDER_COLUMNS, view = [...views, ...columns].find(v => v === query.view) ?? 'open', q = String(query.q ?? '').trim().slice(0, 120)
  const today = await companyToday(), add = (customer: string) => hasPermission(user, 'orders.manage') && <Link className="btn btn-main" href={`${base}/new${customer ? `?customer=${customer}` : ''}`}>{t(quote ? 'quotes.add' : 'orders.add')}</Link>
  const name = (v: OrderView | QuoteView) => (v === 'all' ? t('common.all') : t(quote ? `quotes.view.${v as Exclude<QuoteView, 'all'>}` : `orders.view.${v as Exclude<OrderView, 'all'>}`))
  if (await showsBoard(query)) {
    const lists = await Promise.all(columns.map(v => orderList(kind, { q: '', customerId: '', view: v, today, page: 1, size: BOARD_SIZE })))
    return <><div className="page-head"><div><h1>{t(quote ? 'page.quotes' : 'page.orders')}</h1></div><Filters action={base}><input type="hidden" name="view" value="all" /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" placeholder={t('orders.search.hint')} /></div></Filters><div className="row"><ViewSwitch base={base} board />{add('')}</div></div>
      {lists.some(l => l.total) ? <Board label={t(quote ? 'page.quotes' : 'page.orders')} columns={columns.map((v, i) => ({ id: v, title: name(v), tone: TONES[v] ?? 'plain', href: `${base}?view=${v}`, count: lists[i].total, sum: formatMoney(lists[i].sum, locale), cards: lists[i].rows.map(r => ({ href: `${base}/${r.id}`, number: r.number, name: r.customer, amount: formatMoney(r.total, locale), note: r.wantedOn ? t(quote ? 'board.until' : 'board.wanted', { day: formatDay(r.wantedOn, locale) }) : formatDay(r.orderedOn, locale), bad: r.late && !quote, tag: !quote && r.late && t('orders.late'), by: r.seller })) }))} /> : <p className="card">{t(quote ? 'quotes.empty' : 'orders.empty')}</p>}</>
  }
  const one = query.customer ? await db.customer.findUnique({ where: { id: String(query.customer) }, select: { id: true, name: true } }) : null, customer = one?.id ?? '', { rows, page, pages } = await orderList(kind, { q, customerId: customer, view, today, page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: OrderQuery) => `${base}?${new URLSearchParams(Object.entries({ view, customer, q, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t(quote ? 'page.quotes' : 'page.orders')}</h1><p>{t(quote ? 'quotes.intro' : 'orders.intro')}</p></div><div className="row"><ViewSwitch base={base} board={false} />{add(customer)}</div></div>
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{(views.includes(view) ? views : [view, ...views]).map(v => <Link key={v} href={link({ view: v })} aria-current={v === view ? 'true' : undefined}>{name(v)}</Link>)}</nav>
    <Filters action={base}><input type="hidden" name="view" value={view} />{customer && <input type="hidden" name="customer" value={customer} />}<div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('orders.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {one && <p className="said">{t('invoices.only')} <strong><bdi>{one.name}</bdi></strong> <Link href={link({ customer: '' })}>{t('invoices.everyone')}</Link></p>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t(quote ? 'quotes.quote' : 'orders.order')}</th><th>{t('invoices.customer')}</th><th>{t(quote ? 'quotes.date' : 'orders.date')}</th><th>{t(quote ? 'quotes.until' : 'orders.wanted')}</th><th className="num">{t('purchases.total')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link href={`${base}/${r.id}`} className="ltr">{r.number}</Link>{r.reference && <div className="muted"><bdi>{r.reference}</bdi></div>}</td><td><bdi>{r.customer}</bdi></td><td>{formatDay(r.orderedOn, locale)}</td><td>{r.wantedOn ? formatDay(r.wantedOn, locale) : '–'}{!quote && r.late && <div><span className="pill pill-bad">{t('orders.late')}</span></div>}</td><td className="num">{formatMoney(r.total, locale)}</td>
      <td>{quote ? <span className={QUOTE_PILL[r.state as QuoteState]}>{t(`quotes.state.${r.state as QuoteState}`)}</span> : <span className={ORDER_PILL[r.state as OrderState]}>{t(`orders.state.${r.state as OrderState}`)}</span>}{r.short && <div><span className="pill pill-bad">{t('orders.short')}</span></div>}</td></tr>)}</tbody></table></div> : <p className="card">{t(view === 'open' && !q && !customer ? (quote ? 'quotes.empty' : 'orders.empty') : quote ? 'quotes.none' : 'orders.none')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
