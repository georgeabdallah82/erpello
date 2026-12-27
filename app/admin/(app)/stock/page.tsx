import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { NoLocation } from '@/components/no-location'
import { getI18n } from '@/lib/i18n/server'
import { qty } from '@/lib/measures'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { STATES, stockLevels } from '@/lib/stock-list'

type Query = { q?: string; location?: string; state?: string; page?: string }
const PILL = { ok: 'pill pill-ok', low: 'pill pill-wait', out: 'pill pill-bad' }
export async function generateMetadata() { return { title: (await getI18n()).t('page.stock') } }
export default async function StockPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!await pageUser('inventory.view')) return <Denied />
  const { t } = await getI18n(), query = await searchParams, locations = await openLocations()
  const head = <div className="page-head"><div><h1>{t('page.stock')}</h1><p>{t('stock.intro')}</p></div></div>
  if (!locations.length) return <>{head}<NoLocation /></>
  const q = String(query.q ?? '').trim().slice(0, 120), location = locations.find(l => l.id === query.location)?.id ?? '', state = STATES.find(s => s === query.state)
  const { rows, counts, page, pages } = await stockLevels({ q, locationId: location, state, page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => { const next = new URLSearchParams(Object.entries({ q, location, state: state ?? '', ...change }).filter(([, v]) => v)); return `/admin/stock${next.size ? `?${next}` : ''}` }
  return <>{head}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{[undefined, ...STATES].map(s => <Link key={s ?? 'all'} href={link({ state: s ?? '' })} aria-current={s === state ? 'true' : undefined}>{t(s ? `stock.state.${s}` : 'common.all')} <span className="muted">{s ? counts[s] : STATES.reduce((n, x) => n + counts[x], 0)}</span></Link>)}</nav>
    <Filters action="/admin/stock">
      <div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('stock.find.hint')} /></div>
      {locations.length > 1 && <div className="field"><label htmlFor="location">{t('stock.location')}</label><select id="location" name="location" defaultValue={location}><option value="">{t('common.all')}</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
      {state && <input type="hidden" name="state" value={state} />}<button className="btn">{t('common.search')}</button>
    </Filters>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('products.sku')}</th><th className="num">{t('stock.onHand')}</th><th className="num">{t('stock.reserved')}</th><th className="num">{t('stock.free')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={`${r.productId}:${r.variantId ?? ''}`}>
      <td><Link href={`/admin/stock/${r.productId}`}><bdi>{r.name}</bdi></Link>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}</td><td><span className="ltr">{r.sku}</span></td><td className="num">{qty(t, r.onHand, r.measure)}</td><td className="num">{qty(t, r.reserved, r.measure)}</td><td className="num"><strong>{qty(t, r.onHand - r.reserved, r.measure)}</strong></td><td><span className={PILL[r.state]}>{t(`stock.state.${r.state}`)}</span></td></tr>)}</tbody></table></div>
      : <p className="card">{t(q || state ? 'products.noMatch' : 'stock.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
