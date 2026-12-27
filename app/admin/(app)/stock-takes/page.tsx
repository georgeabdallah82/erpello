import Link from 'next/link'
import { Denied } from '@/components/denied'
import { NoLocation } from '@/components/no-location'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { locationList } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { TAKE_PILL } from './pill'
import { StartTake } from './start-take'

const SIZE = 50
export async function generateMetadata() { return { title: (await getI18n()).t('page.takes') } }
export default async function StockTakesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), [all, total, { timeZone }] = await Promise.all([locationList(), db.stockTake.count(), getCompanyProfile()])
  const pages = Math.max(1, Math.ceil(total / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number((await searchParams).page)) || 1)), open = all.filter(l => l.status === 'ACTIVE')
  const rows = await db.stockTake.findMany({ include: { _count: { select: { lines: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * SIZE, take: SIZE })
  const name = new Map(all.map(l => [l.id, l.name]))
  // A location where nothing ever moved can take its opening stock.
  const moved = new Set((await db.inventoryItem.findMany({ where: { movements: { some: {} } }, distinct: ['locationId'], select: { locationId: true } })).map(i => i.locationId))
  return <><div className="page-head"><div><h1>{t('page.takes')}</h1><p>{t('takes.intro')}</p></div>{open.length > 0 && hasPermission(user, 'inventory.manage') && <StartTake locations={open.map(l => ({ id: l.id, name: l.name, fresh: !moved.has(l.id) }))} />}</div>
    <section className="list">{!open.length ? <NoLocation /> : rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('transfers.number')}</th><th>{t('stock.location')}</th><th className="num">{t('takes.counted')}</th><th>{t('common.date')}</th><th>{t('transfers.notes')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link href={`/admin/stock-takes/${r.id}`} className="ltr">{r.number}</Link></td><td><bdi>{name.get(r.locationId)}</bdi></td><td className="num">{r._count.lines}</td><td>{formatDateTime(r.createdAt, locale, timeZone)}</td><td>{r.opening && <span className="pill">{t('takes.opening')}</span>} <bdi>{r.note}</bdi></td><td><span className={TAKE_PILL[r.status]}>{t(`takes.status.${r.status as 'OPEN'}`)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t('takes.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={`/admin/stock-takes?page=${page - 1}`}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={`/admin/stock-takes?page=${page + 1}`}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
