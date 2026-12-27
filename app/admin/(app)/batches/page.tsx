import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { NoLocation } from '@/components/no-location'
import { VIEWS, batchList, companyToday, day } from '@/lib/batches'
import { formatDay, formatDaysLeft } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { anySum, qty, sumText } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { BatchActions, RecordBatch } from './batch-actions'

type Query = { q?: string; location?: string; view?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.batches') } }
export default async function BatchesPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, [locations, today] = await Promise.all([openLocations(), companyToday()]), canEdit = hasPermission(user, 'inventory.manage')
  const head = <div className="page-head"><div><h1>{t('page.batches')}</h1><p>{t('batches.intro')}</p></div>{canEdit && locations.length > 0 && <RecordBatch locations={locations} today={today} />}</div>
  if (!locations.length) return <>{head}<NoLocation /></>
  const q = String(query.q ?? '').trim().slice(0, 120), location = locations.find(l => l.id === query.location)?.id ?? '', view = VIEWS.find(v => v === query.view) ?? 'soon'
  const { rows, buckets, page, pages } = await batchList({ q, locationId: location, view, today, page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => `/admin/batches?${new URLSearchParams(Object.entries({ q, location, view, ...change }).filter(([, v]) => v))}`
  return <>{head}
    <dl className="stats">{buckets.map(b => <div key={b.bucket} className="card"><dt>{t(`batches.bucket.${b.bucket}`)}</dt><dd><strong className={b.bucket === 'expired' && anySum(b) ? 'bad' : undefined}>{b.KG + b.L + b.M ? sumText(t, b, true) : t('batches.pieces', { count: b.pieces })}</strong><span className="muted">{formatMoney(b.value, locale)}</span></dd></div>)}</dl>
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{VIEWS.map(v => <Link key={v} href={link({ view: v })} aria-current={v === view ? 'true' : undefined}>{t(`batches.view.${v}`)}</Link>)}</nav>
    <Filters action="/admin/batches">
      <div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('batches.search.hint')} /></div>
      {locations.length > 1 && <div className="field"><label htmlFor="location">{t('stock.location')}</label><select id="location" name="location" defaultValue={location}><option value="">{t('common.all')}</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
      <input type="hidden" name="view" value={view} /><button className="btn">{t('common.search')}</button>
    </Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('batches.lot')}</th><th>{t('batches.expires')}</th><th>{t('stock.location')}</th><th className="num">{t('batches.left')}</th><th className="num">{t('batches.value')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(b => <tr key={b.id}>
      <td><Link href={`/admin/stock/${b.productId}`}><bdi>{b.name}</bdi></Link>{b.size && <span className="muted"> · <bdi>{b.size}</bdi></span>}<div className="muted"><span className="ltr">{b.sku}</span></div></td>
      <td><bdi>{b.lot}</bdi><div className="muted">{t('batches.came', { count: qty(t, b.receivedQty, b.measure), when: formatDay(b.receivedOn, locale) })}</div>{b.note && <div className="muted"><bdi>{b.note}</bdi></div>}</td>
      <td>{b.expiresOn ? <>{formatDay(b.expiresOn, locale)}{b.remaining > 0 && <div><span className={b.daysLeft! < 0 ? 'pill pill-bad' : b.daysLeft! <= 30 ? 'pill pill-wait' : 'pill'}>{b.daysLeft! < 0 ? t('batches.expired') : formatDaysLeft(b.daysLeft!, locale)}</span></div>}</> : t('batches.noDate')}</td>
      <td><bdi>{b.location}</bdi></td><td className="num"><strong>{qty(t, b.remaining, b.measure)}</strong>{b.writtenOff > 0 && <div className="muted">{t('batches.writtenOff', { count: qty(t, b.writtenOff, b.measure) })}</div>}</td><td className="num">{b.remaining ? (b.value == null ? <span className="muted">{t('batches.noCost')}</span> : formatMoney(b.value, locale)) : ''}</td>
      {canEdit && <td className="actions">{!b.closedReason && <BatchActions batch={{ measure: b.measure, id: b.id, name: b.size ? `${b.name}, ${b.size}` : b.name, lot: b.lot, expiresOn: b.expiresOn ? day(b.expiresOn) : '', remaining: b.remaining, note: b.note ?? '', expired: b.daysLeft != null && b.daysLeft < 0 }} />}</td>}</tr>)}</tbody></table></div>
      : <p className="card">{t(q || location ? 'batches.none' : view === 'soon' || view === 'expired' ? `batches.none.${view}` : 'batches.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
