import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { RecordPage } from '@/components/record'
import { getCompanyProfile } from '@/lib/company/profile'
import { cardPage } from '@/lib/gift-cards-server'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { CloseCard } from './close'

export async function generateMetadata() { return { title: (await getI18n()).t('gifts.card') } }
export default async function GiftCardPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('giftCards.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, [x, { timeZone }] = await Promise.all([cardPage(id), getCompanyProfile()])
  if (!x) notFound()
  const { card, left, state, moves } = x, money = (n: number) => formatMoney(n, locale), sells = hasPermission(user, 'pos.sell')
  return <RecordPage title={<><h1>{t('till.method.GIFT_CARD')} <span className="ltr">{`\u2026${card.last4}`}</span></h1><span className={state === 'open' ? 'pill pill-ok' : 'pill'}>{t(`gifts.state.${state}`)}</span></>} sub={formatDateTime(card.createdAt, locale, timeZone)} actions={hasPermission(user, 'giftCards.manage') && !card.closedAt && <CloseCard id={card.id} left={left} />} about={[{ entity: 'GiftCard', id: card.id }]} shortcuts={[{ label: t('gifts.left'), value: money(left) }]}>
    <section className="card"><dl className="facts">{card.customer && <div><dt>{t('invoices.customer')}</dt><dd>{hasPermission(user, 'receivables.view') ? <Link href={`/admin/receivables/${card.customer.id}`}><bdi>{card.customer.name}</bdi></Link> : <bdi>{card.customer.name}</bdi>}</dd></div>}<div><dt>{t('gifts.until')}</dt><dd>{card.endsOn ? formatDay(card.endsOn, locale) : '\u2013'}</dd></div>{card.note && <div><dt>{t('gifts.note')}</dt><dd><bdi>{card.note}</bdi></dd></div>}</dl></section>
    <section className="card"><h2>{t('gifts.moves')}</h2><div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th><th>{t('till.cash.what')}</th><th>{t('gifts.where')}</th><th>{t('bills.why')}</th><th className="num">{t('bills.amount')}</th></tr></thead><tbody>{moves.map((m, i) => <tr key={i}><td>{formatDateTime(m.at, locale, timeZone)}</td><td>{t(`gifts.move.${m.type}`)}</td><td>{!m.number ? '\u2013' : sells && m.href ? <Link className="ltr" href={m.href}>{m.number}</Link> : <span className="ltr">{m.number}</span>}</td><td>{m.note ? <bdi>{m.note}</bdi> : '\u2013'}</td><td className="num"><span className="ltr">{money(m.amount)}</span></td></tr>)}</tbody><tfoot><tr><th scope="row" colSpan={4}>{t('gifts.left')}</th><td className="num">{money(left)}</td></tr></tfoot></table></div></section>
  </RecordPage>
}
