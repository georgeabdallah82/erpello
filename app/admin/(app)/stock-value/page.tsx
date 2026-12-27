import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { DownloadButton } from '@/components/download-button'
import { balances } from '@/lib/accounting-server'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { per, qty, scaleOf, sumText } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { ON_THE_WAY, costChanges, readValueFilter, stockValue, valueByPlace } from '@/lib/stock-value'

type Query = { q?: string; location?: string; nocost?: string; view?: string; product?: string; page?: string }
const SIZE = 50
export async function generateMetadata() { return { title: (await getI18n()).t('page.stockValue') } }
export default async function StockValuePage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('stockValue.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, { timeZone, currency } = await getCompanyProfile(), filter = readValueFilter(query), { q, at, noCost } = filter, changes = query.view === 'changes', wanted = Math.trunc(Number(query.page)) || 1
  const money = (n: number) => formatMoney(n, locale, currency)
  const link = (change: Query) => { const next = new URLSearchParams(Object.entries({ q, location: at, nocost: noCost ? '1' : '', view: changes ? 'changes' : '', product: changes ? query.product ?? '' : '', ...change }).filter((x): x is [string, string] => !!x[1])); return `/admin/stock-value${next.size ? `?${next}` : ''}` }
  const pager = (page: number, pages: number) => pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>
  const head = (more?: React.ReactNode) => <><div className="page-head"><div><h1>{t('page.stockValue')}</h1><p>{t('value.intro')}</p></div>{more}</div>
    <nav className="tabs" aria-label={t('page.stockValue')}><Link href="/admin/stock-value" aria-current={changes ? undefined : 'true'}>{t('value.now')}</Link><Link href="/admin/stock-value?view=changes" aria-current={changes ? 'true' : undefined}>{t('value.changes')}</Link></nav></>

  if (changes) {
    const productId = String(query.product ?? ''), [list, one] = await Promise.all([costChanges({ q, productId }, wanted, SIZE), productId ? db.product.findUnique({ where: { id: productId }, select: { name: true } }) : null]), orders = hasPermission(user, 'purchaseOrders.view'), bills = hasPermission(user, 'payables.view')
    const cost = (n: number | null) => n === null ? <span className="muted">{t('value.unknown')}</span> : money(n)
    return <>{head()}<p className="muted">{t('value.changes.intro')}</p>
      <section className="list">{one ? <p className="row said"><strong><bdi>{one.name}</bdi></strong><Link className="btn btn-small" href="/admin/stock-value?view=changes">{t('entries.clear')}</Link></p>
        : <Filters action="/admin/stock-value"><input type="hidden" name="view" value="changes" /><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('stock.find.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>}
      {list.rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('products.product')}</th><th>{t('value.why')}</th><th className="num">{t('value.before')}</th><th className="num">{t('value.after')}</th><th className="num">{t('value.difference')}</th></tr></thead><tbody>{list.rows.map(c => <tr key={c.id}>
        <td>{formatDateTime(c.at, locale, timeZone)}</td><td><Link href={link({ product: c.productId, q: '', page: '' })}><bdi>{c.name}</bdi></Link>{c.size && <span className="muted"> · <bdi>{c.size}</bdi></span>}</td>
        <td>{t(c.source === 'receipt' ? 'value.source.receipt' : c.source === 'start' ? 'value.source.start' : c.source === 'landed' ? 'landed.title' : c.source === 'landed_void' ? 'landed.voided' : 'value.source.edit')}{c.reference && <> {c.orderId && orders ? <Link className="ltr" href={`/admin/purchase-orders/${c.orderId}`}>{c.reference}</Link> : c.billId && bills ? <Link className="ltr" href={`/admin/bills/${c.billId}`}>{c.reference}</Link> : <span className="ltr">{c.reference}</span>}</>}
          {c.source === 'receipt' && <div className="muted">{t('value.average', { had: qty(t, c.pieces ?? 0, c.measure), came: qty(t, c.received ?? 0, c.measure), cost: money(c.unitCost ?? 0), each: per(t, c.measure) || t('measure.each') })}</div>}</td>
        <td className="num">{cost(c.oldCost)}</td><td className="num">{cost(c.newCost)}</td><td className="num"><span className="ltr">{c.value > 0 ? '+' : ''}{money(c.value)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t(q ? 'products.noMatch' : 'value.changes.empty')}</p>}
      {pager(list.page, list.pages)}</section></>
  }

  const books = hasPermission(user, 'accounting.view'), [all, list, places, accounts] = await Promise.all([stockValue({ q: '', at: '', noCost: false }, 1, 1), stockValue(filter, wanted, SIZE), valueByPlace(), books ? balances() : null])
  const stock = accounts?.find(a => a.systemKey === 'stock'), booked = stock ? stock.debit - stock.credit : 0, off = booked !== all.totals.value, filtered = !!(q || at || noCost)
  const product = hasPermission(user, 'products.view') ? '/admin/products' : hasPermission(user, 'inventory.view') ? '/admin/stock' : null
  return <>{head(all.totals.items > 0 && <DownloadButton url={link({}).replace('/admin/stock-value', '/api/admin/stock-value/export')} label={t('value.export')} />)}
    <dl className="stats"><div className="card"><dt>{t('value.atCost')}</dt><dd><strong>{money(all.totals.value)}</strong></dd></div><div className="card"><dt>{t('value.atPrice')}</dt><dd><strong>{money(all.totals.retail)}</strong></dd></div><div className="card"><dt>{t('value.pieces')}</dt><dd><strong>{sumText(t, all.totals)}</strong></dd></div>
      {accounts && <div className="card"><dt>{t('value.books')}</dt><dd><strong>{money(booked)}</strong></dd></div>}</dl>
    {accounts && (all.totals.items > 0 || booked !== 0) && <p className={off ? 'note' : 'muted'}>{t(off ? 'value.books.off' : 'value.books.same')}{off && <> <Link href="/admin/books">{t('page.books')}</Link></>}</p>}
    {all.totals.noCost > 0 && !noCost && <p className="note">{t('value.noCost', { n: all.totals.noCost })} <Link href="/admin/stock-value?nocost=1">{t('value.noCost.show')}</Link></p>}
    {places.length > 1 && <section className="card"><h2>{t('value.places')}</h2><div className="table-wrap"><table><thead><tr><th>{t('stock.location')}</th><th className="num">{t('value.pieces')}</th><th className="num">{t('value.atCost')}</th></tr></thead><tbody>{places.map(p => <tr key={p.id ?? ''}><td><Link href={link({ location: p.id ?? ON_THE_WAY, page: '' })}>{p.id ? <bdi>{p.name}</bdi> : t('value.onTheWay')}</Link></td><td className="num">{sumText(t, p)}</td><td className="num">{money(p.value)}</td></tr>)}</tbody></table></div></section>}
    <h2>{t('value.items')}</h2><section className="list">
      <Filters action="/admin/stock-value"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('stock.find.hint')} /></div>
        {(places.length > 1 || at) && <div className="field"><label htmlFor="location">{t('stock.location')}</label><select id="location" name="location" defaultValue={at}><option value="">{t('common.all')}</option>{places.map(p => <option key={p.id ?? ''} value={p.id ?? ON_THE_WAY}>{p.name ?? t('value.onTheWay')}</option>)}</select></div>}
        <label className="tick"><input type="checkbox" name="nocost" value="1" defaultChecked={noCost} /><span>{t('value.noCost.only')}</span></label><button className="btn">{t('common.search')}</button>{filtered && <Link className="btn btn-quiet" href="/admin/stock-value">{t('entries.clear')}</Link>}</Filters>
      {list.rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('products.sku')}</th><th className="num">{t('value.pieces')}</th><th className="num">{t('products.cost')}</th><th className="num">{t('value.atCost')}</th><th className="num">{t('value.atPrice')}</th></tr></thead>
        <tbody>{list.rows.map(r => <tr key={`${r.productId}:${r.variantId ?? ''}`}><td>{product ? <Link href={`${product}/${r.productId}`}><bdi>{r.name}</bdi></Link> : <bdi>{r.name}</bdi>}{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}</td><td><span className="ltr">{r.sku}</span></td><td className="num">{scaleOf(r.measure) === 1 ? r.quantity.toLocaleString('en-US') : qty(t, r.quantity, r.measure)}</td>
          <td className="num">{r.cost === null ? <span className="pill pill-wait">{t('value.unknown')}</span> : <Link href={`/admin/stock-value?view=changes&product=${encodeURIComponent(r.productId)}`}>{money(r.cost)}</Link>}{r.cost !== null && scaleOf(r.measure) !== 1 && <div className="muted">{per(t, r.measure)}</div>}</td><td className="num">{r.cost === null ? '' : money(r.value)}</td><td className="num">{money(r.retail)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={2}>{t('books.total')}</th><td className="num"><strong>{sumText(t, list.totals)}</strong></td><td /><td className="num"><strong>{money(list.totals.value)}</strong></td><td className="num"><strong>{money(list.totals.retail)}</strong></td></tr></tfoot></table></div>
        : <p className="card">{t(filtered ? 'products.noMatch' : 'value.empty')}</p>}
      {pager(list.page, list.pages)}</section></>
}
