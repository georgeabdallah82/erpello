import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ENTRY_SOURCES } from '@/lib/accounting'
import { balances, entries, recordLinks } from '@/lib/accounting-server'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { accountName } from '../account-name'

const SIZE = 50
type Query = { account?: string; from?: string; to?: string; page?: string }
const readDate = (s: unknown) => { const d = typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null; return d && !Number.isNaN(+d) ? d : undefined }
export async function generateMetadata() { return { title: (await getI18n()).t('page.entries') } }
export default async function EntriesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('accounting.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, accounts = await balances(), account = accounts.find(a => a.id === query.account), from = readDate(query.from), to = readDate(query.to)
  const [list, { currency }] = await Promise.all([entries({ account: account?.id, from, to }, Math.trunc(Number(query.page)) || 1, SIZE), getCompanyProfile()]), links = await recordLinks(list.rows.map(e => e.documentKey))
  const money = (n: number) => n ? formatMoney(n, locale, currency) : '', filtered = !!(account || from || to), iso = (d?: Date) => d?.toISOString().slice(0, 10) ?? ''
  const may = (href: string) => hasPermission(user, href.startsWith('/admin/purchase-orders') ? 'purchaseOrders.view' : href.startsWith('/admin/transfers') ? 'transfers.view' : 'inventory.view')
  const link = (page: number) => `/admin/books/entries?${new URLSearchParams({ ...(account ? { account: account.id } : {}), ...(from ? { from: iso(from) } : {}), ...(to ? { to: iso(to) } : {}), ...(page > 1 ? { page: String(page) } : {}) })}`
  return <><div className="page-head"><div><h1>{t('page.entries')}</h1><p>{t('entries.intro')}</p></div></div>
    <section className="list"><Filters key={link(1)} action="/admin/books/entries"><div className="field"><label htmlFor="account">{t('books.account')}</label><select id="account" name="account" defaultValue={account?.id ?? ''}><option value="">{t('common.all')}</option>{accounts.filter(a => a.debit || a.credit).map(a => <option key={a.id} value={a.id}>{`${a.code} ${accountName(t, a)}`}</option>)}</select></div>
      <div className="field"><label htmlFor="from">{t('entries.from')}</label><input id="from" name="from" type="date" defaultValue={iso(from)} /></div><div className="field"><label htmlFor="to">{t('entries.to')}</label><input id="to" name="to" type="date" defaultValue={iso(to)} /></div>
      <button className="btn" type="submit">{t('entries.show')}</button>{filtered && <Link className="btn btn-quiet" href="/admin/books/entries">{t('entries.clear')}</Link>}</Filters>
    {list.rows.length ? <div className="table-wrap"><table className="entries"><thead><tr><th>{t('entries.number')}</th><th>{t('entries.what')}</th><th>{t('books.account')}</th><th className="num">{t('books.debit')}</th><th className="num">{t('books.credit')}</th></tr></thead>
      {list.rows.map(e => { const href = links.get(e.documentKey), source = ENTRY_SOURCES.find(s => s === e.source); return <tbody key={e.id}>{e.lines.map((l, i) => <tr key={l.id}>
        {i === 0 && <><td rowSpan={e.lines.length}><span className="ltr">{e.number}</span><div className="muted">{formatDay(e.date, locale)}</div></td><td rowSpan={e.lines.length}>{source && <strong>{t(`entries.source.${source}`)}</strong>}<div>{href && may(href) ? <Link href={href}><bdi>{e.memo}</bdi></Link> : <bdi>{e.memo}</bdi>}</div>{e.lateFrom && <div className="muted">{t('entries.late', { day: formatDay(e.lateFrom, locale) })}</div>}</td></>}
        <td><bdi>{accountName(t, l.account)}</bdi></td><td className="num">{money(l.debit)}</td><td className="num">{money(l.credit)}</td></tr>)}</tbody> })}</table></div> : <p className="card">{t(filtered ? 'entries.none' : 'books.empty')}</p>}
    {list.pages > 1 && <nav className="pager" aria-label={t('activity.page', { page: list.page, pages: list.pages })}>{list.page > 1 && <Link className="btn" href={link(list.page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page: list.page, pages: list.pages })}</span>{list.page < list.pages && <Link className="btn" href={link(list.page + 1)}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
