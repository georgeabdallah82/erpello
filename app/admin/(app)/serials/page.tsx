import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { SERIAL_PILL, SERIAL_STATES } from '@/lib/serials'
import { missingSerials, serialList } from '@/lib/serials-server'
import { AddSerials } from './actions'

type Query = { q?: string; state?: string; product?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.serials') } }
export default async function SerialsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), state = SERIAL_STATES.find(s => s === query.state) ?? '', canEdit = hasPermission(user, 'inventory.manage'), seesCustomers = hasPermission(user, 'customers.view')
  const [one, locations, missing, { timeZone }, any] = await Promise.all([query.product ? db.product.findUnique({ where: { id: String(query.product) }, select: { id: true, name: true } }) : null, openLocations(), missingSerials(), getCompanyProfile(), db.product.count({ where: { serials: true } })]), product = one?.id ?? ''
  const { rows, total, page, pages } = await serialList({ q, state, productId: product, page: Math.trunc(Number(query.page)) || 1, size: 50 })
  const link = (change: Query) => `/admin/serials?${new URLSearchParams(Object.entries({ q, state, product, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t('page.serials')}</h1><p>{t('serials.intro')}</p></div>{canEdit && any > 0 && locations.length > 0 && <AddSerials locations={locations.map(l => ({ id: l.id, name: l.name }))} />}</div>
    {!any && <p className="note">{t('serials.how')}</p>}
    {missing.length > 0 && <details className="card"><summary>{t('serials.missing', { count: missing.reduce((n, m) => n + m.missing, 0) })}</summary><div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('stock.location')}</th><th className="num">{t('serials.missing.count')}</th></tr></thead><tbody>{missing.map(m => <tr key={`${m.productId}:${m.variantId ?? ''}:${m.locationId}`}><td><Link href={`/admin/stock/${m.productId}`}><bdi>{m.name}</bdi></Link>{m.size && <span className="muted"> · <bdi>{m.size}</bdi></span>}</td><td><bdi>{m.location}</bdi></td><td className="num">{m.missing}</td></tr>)}</tbody></table></div></details>}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}><Link href={link({ state: '' })} aria-current={!state ? 'true' : undefined}>{t('common.all')}</Link>{SERIAL_STATES.map(s => <Link key={s} href={link({ state: s })} aria-current={s === state ? 'true' : undefined}>{t(`serials.state.${s}`)}</Link>)}</nav>
    <Filters action="/admin/serials">{state && <input type="hidden" name="state" value={state} />}{product && <input type="hidden" name="product" value={product} />}<div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={q} placeholder={t('serials.search')} /></div><button className="btn">{t('common.search')}</button></Filters>
    {one && <p className="said">{t('serials.only')} <strong><bdi>{one.name}</bdi></strong> <Link href={link({ product: '' })}>{t('serials.every')}</Link></p>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('serials.one')}</th><th>{t('products.product')}</th><th>{t('serials.where')}</th><th>{t('common.status')}</th><th>{t('serials.since')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link className="ltr" href={`/admin/serials/${r.id}`}>{r.code}</Link></td><td><bdi>{r.name}</bdi>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}<div className="muted"><span className="ltr">{r.sku}</span></div></td>
      <td>{r.customer ? (seesCustomers ? <Link href={`/admin/customers/${r.customerId}`}><bdi>{r.customer}</bdi></Link> : <bdi>{r.customer}</bdi>) : r.location ? <bdi>{r.location}</bdi> : '–'}</td><td><span className={SERIAL_PILL[r.status]}>{t(`serials.state.${r.status}`)}</span>{r.held && <> <span className="pill pill-wait">{t('serials.held')}</span></>}</td><td>{formatDateTime(r.updatedAt, locale, timeZone)}</td></tr>)}</tbody></table></div> : <p className="card">{t(q || state || product || total ? 'serials.none' : 'serials.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
