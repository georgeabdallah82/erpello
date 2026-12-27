import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Delta } from '@/components/delta'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { qty, sumText, type Sums } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { notCounted, takeLines, takeTotals, takeWeighed } from '@/lib/stock-takes'
import { TAKE_PILL } from '../pill'
import { CountPanel } from './count-panel'
import { RemoveCount } from './remove-count'
import { RecordPage } from '@/components/record'
import { stepsOf } from '@/lib/steps'

const SIZE = 100
export async function generateMetadata() { return { title: (await getI18n()).t('takes.take') } }
export default async function StockTakePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ show?: string; page?: string }> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, take = await db.stockTake.findUnique({ where: { id: (await params).id } })
  if (!take) notFound()
  const only = query.show === 'changed', isOpen = take.status === 'OPEN', canEdit = isOpen && hasPermission(user, 'inventory.manage')
  const [totals, location, { timeZone }, left, weighed] = await Promise.all([takeTotals(db, take.id), db.storeLocation.findUnique({ where: { id: take.locationId }, select: { name: true } }), getCompanyProfile(), isOpen ? notCounted(take) : null, takeWeighed(take.id)])
  const sum = (way: 'up' | 'down') => ({ pieces: totals[way], KG: 0, L: 0, M: 0, ...Object.fromEntries(weighed.map(w => [w.measure, w[way]])) }) as Sums, sign = (way: 'up' | 'down', s: string) => (sum(way).pieces + weighed.reduce((n, w) => n + w[way], 0) ? s : '')
  const count = only ? totals.changed : totals.lines, pages = Math.max(1, Math.ceil(count / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const lines = await takeLines(take.id, only, page, SIZE), link = (show: boolean, p = 1) => `/admin/stock-takes/${take.id}${show || p > 1 ? `?${new URLSearchParams({ ...(show ? { show: 'changed' } : {}), ...(p > 1 ? { page: String(p) } : {}) })}` : ''}`
  // What stock is worth is only for people who see costs.
  const costs = hasPermission(user, 'products.manage'), money = (cents: number) => <span className="ltr">{formatMoney(cents, locale)}</span>
  return <RecordPage title={<><h1>{t('takes.take')} <span className="ltr">{take.number}</span></h1>{take.opening && <span className="pill">{t('takes.opening')}</span>}<span className={TAKE_PILL[take.status]}>{t(`takes.status.${take.status as 'OPEN'}`)}</span></>} sub={<><bdi>{location?.name}</bdi>{` · ${formatDateTime(take.createdAt, locale, timeZone)}`}{take.note && <> · <bdi>{take.note}</bdi></>}</>} about={[{ entity: 'StockTake', id: take.id }]} steps={stepsOf([{ at: 'OPEN', label: t('takes.status.OPEN') }, { at: 'POSTED', label: t('takes.status.POSTED') }], take.status, take.status === 'CANCELLED' ? { label: t('takes.status.CANCELLED') } : undefined)}>
    {take.postedAt && <p className="note note-ok">{t('takes.postedOn', { when: formatDateTime(take.postedAt, locale, timeZone) })}</p>}
    {canEdit && <CountPanel id={take.id} locationId={take.locationId} counted={totals.lines} changed={totals.changed} />}
    <section className="card"><h2>{t('takes.result')}</h2><ul className="plain-list">
      <li><span>{t('takes.countedItems')}</span><strong>{totals.lines}</strong></li><li><span>{t('takes.found')}</span><strong className="ltr">{sign('up', '+')}{sumText(t, sum('up'))}</strong></li><li><span>{t('takes.lost')}</span><strong className="ltr">{sign('down', '-')}{sumText(t, sum('down'))}</strong></li>
      {costs && <><li><span>{t('takes.gain')}</span><strong>{money(totals.gain)}</strong></li><li><span>{t('takes.loss')}</span><strong>{money(totals.loss)}</strong></li></>}</ul>
      {costs && totals.noCost > 0 && <p className="note">{t('takes.noCost', { count: totals.noCost })}</p>}
      {left && left.total > 0 && <p className="note">{t('takes.left', { count: left.total })} <bdi>{left.rows.map(r => `${r.size ? `${r.name} (${r.size})` : r.name}: ${qty(t, r.quantity, r.measure)}`).join(locale === 'ar' ? '، ' : ', ')}{left.total > left.rows.length && '…'}</bdi></p>}</section>
    <nav className="tabs" aria-label={t('common.status')}><Link href={link(false)} aria-current={only ? undefined : 'true'}>{t('common.all')} <span className="muted">{totals.lines}</span></Link><Link href={link(true)} aria-current={only ? 'true' : undefined}>{t('takes.differences')} <span className="muted">{totals.changed}</span></Link></nav>
    {lines.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('takes.expected')}</th><th className="num">{t('takes.counted')}</th><th className="num">{t('takes.difference')}</th><th>{t('activity.who')}</th>{canEdit && <th aria-label={t('takes.remove')} />}</tr></thead><tbody>{lines.map(l => { const d = l.counted - l.expected; return <tr key={l.id}>
      <td><Link href={`/admin/stock/${l.productId}`}><bdi>{l.name}</bdi></Link>{l.size && <span className="muted"> · <bdi>{l.size}</bdi></span>}<div className="muted"><span className="ltr">{l.sku}</span></div></td><td className="num">{qty(t, l.expected, l.measure)}</td><td className="num"><strong>{qty(t, l.counted, l.measure)}</strong></td><td className="num"><span className={d < 0 ? 'problem' : undefined}><Delta t={t} n={d} measure={l.measure} /></span></td><td>{l.by}<div className="muted">{formatDateTime(l.countedAt, locale, timeZone)}</div></td>{canEdit && <td className="actions"><RemoveCount takeId={take.id} lineId={l.id} name={l.size ? `${l.name}, ${l.size}` : l.name} /></td>}</tr> })}</tbody></table></div> : <p className="card">{t(only ? 'takes.noDifferences' : 'takes.noneCounted')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(only, page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(only, page + 1)}>{t('common.next')}</Link>}</nav>}
  </RecordPage>
}
