import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { addUp, sumText } from '@/lib/measures'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { TRANSFER_PILL } from './pill'

const SIZE = 50, STATUSES = ['DRAFT', 'IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const
export async function generateMetadata() { return { title: (await getI18n()).t('page.transfers') } }
export default async function TransfersPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const user = await pageUser('transfers.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, status = STATUSES.find(s => s === query.status), where = status ? { status } : {}
  const [total, locations, { timeZone }] = await Promise.all([db.inventoryTransfer.count({ where }), openLocations(), getCompanyProfile()])
  const pages = Math.max(1, Math.ceil(total / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const rows = await db.inventoryTransfer.findMany({ where, include: { fromLocation: true, toLocation: true, items: { select: { quantity: true, productId: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * SIZE, take: SIZE })
  const measures = new Map((await db.product.findMany({ where: { id: { in: rows.flatMap(r => r.items.map(i => i.productId)) }, measure: { not: 'PIECE' } }, select: { id: true, measure: true } })).map(p => [p.id, p.measure]))
  const link = (s: string, p = 1) => `/admin/transfers?${new URLSearchParams({ ...(s ? { status: s } : {}), ...(p > 1 ? { page: String(p) } : {}) })}`
  return <><div className="page-head"><div><h1>{t('page.transfers')}</h1><p>{t('transfers.intro')}</p></div>{hasPermission(user, 'transfers.manage') && locations.length > 1 && <Link className="btn btn-main" href="/admin/transfers/new">{t('transfers.add')}</Link>}</div>
    {locations.length < 2 && <p className="note">{t('transfers.needTwo')} <Link href="/admin/locations">{t('page.locations')}</Link></p>}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{[undefined, ...STATUSES].map(s => <Link key={s ?? 'all'} href={link(s ?? '')} aria-current={s === status ? 'true' : undefined}>{t(s ? `transfers.status.${s}` : 'common.all')}</Link>)}</nav>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('transfers.number')}</th><th>{t('transfers.from')}</th><th>{t('transfers.to')}</th><th className="num">{t('transfers.pieces')}</th><th>{t('common.date')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link href={`/admin/transfers/${r.id}`} className="ltr">{r.reference}</Link></td><td><bdi>{r.fromLocation.name}</bdi></td><td><bdi>{r.toLocation.name}</bdi></td><td className="num">{sumText(t, addUp(r.items.map(i => ({ n: i.quantity, measure: measures.get(i.productId) }))))}</td><td>{formatDateTime(r.createdAt, locale, timeZone)}</td><td><span className={TRANSFER_PILL[r.status]}>{t(`transfers.status.${r.status}`)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t(status ? 'transfers.none' : 'transfers.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(status ?? '', page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(status ?? '', page + 1)}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
