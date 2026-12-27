import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { NewGiftCard } from '@/components/gift-card'
import { TillAccepts } from '@/components/till-accepts'
import { getCompanyProfile } from '@/lib/company/profile'
import { cardList, type CardState } from '@/lib/gift-cards-server'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'

const STATES: CardState[] = ['open', 'empty', 'over', 'closed']
type Query = { q?: string; state?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.giftCards') } }
export default async function GiftCardsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('giftCards.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 60), state = STATES.find(s => s === query.state) ?? '', canEdit = hasPermission(user, 'giftCards.manage'), money = (n: number) => formatMoney(n, locale)
  const [{ rows, counts, page, pages }, company] = await Promise.all([cardList({ q, state, page: Math.trunc(Number(query.page)) || 1, size: 50 }), getCompanyProfile()]), owed = counts.reduce((n, c) => n + c.left, 0)
  const link = (change: Query) => `/admin/gift-cards?${new URLSearchParams(Object.entries({ q, state, ...change }).filter(([, v]) => v) as [string, string][])}`
  return <><div className="page-head"><div><h1>{t('page.giftCards')}</h1><p>{t('gifts.intro')}</p></div>{canEdit && company.tillGiftCards && <NewGiftCard rate={null} company={company.name} picks={hasPermission(user, 'pos.sell')} />}</div>
    {canEdit ? <TillAccepts what="giftCards" on={company.tillGiftCards} /> : !company.tillGiftCards && <p className="note">{t('gifts.err.offNow')}</p>}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}><Link href={link({ state: '' })} aria-current={!state ? 'true' : undefined}>{t('gifts.view.all')}</Link>{STATES.map(s => <Link key={s} href={link({ state: s })} aria-current={s === state ? 'true' : undefined}>{t(`gifts.state.${s}`)}{' '}<span className="muted">{counts.find(c => c.state === s)?.n ?? 0}</span></Link>)}</nav>
      <Filters action="/admin/gift-cards" >{state && <input type="hidden" name="state" value={state} />}<div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" autoComplete="off" defaultValue={q} placeholder={t('gifts.search')} /></div><button className="btn">{t('common.search')}</button></Filters>
      {owed > 0 && <p className="said">{t('gifts.owed', { amount: money(owed) })}</p>}
      {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('gifts.card')}</th><th>{t('invoices.customer')}</th><th>{t('common.date')}</th><th>{t('gifts.until')}</th><th className="num">{t('gifts.put')}</th><th className="num">{t('gifts.left')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(c => <tr key={c.id}><td><Link href={`/admin/gift-cards/${c.id}`} className="ltr">{`\u2026${c.last4}`}</Link>{c.note && <div className="muted"><bdi>{c.note}</bdi></div>}</td><td>{c.customer ? <bdi>{c.customer}</bdi> : '\u2013'}</td><td>{formatDateTime(c.createdAt, locale, company.timeZone)}</td><td>{c.endsOn ? formatDay(c.endsOn, locale) : '\u2013'}</td><td className="num">{money(c.put)}</td><td className="num">{money(c.left)}</td><td><span className={c.state === 'open' ? 'pill pill-ok' : 'pill'}>{t(`gifts.state.${c.state}`)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t(q || state ? 'gifts.none' : 'gifts.empty')}</p>}
      {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section></>
}
