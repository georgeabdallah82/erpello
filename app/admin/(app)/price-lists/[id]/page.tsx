import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { listItems } from '@/lib/price-lists'
import { db } from '@/lib/prisma'
import { ListItems } from './list-items'

type Query = { q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.priceLists') } }
export default async function PriceListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const user = await pageUser('priceLists.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), list = await db.priceList.findUnique({ where: { id: (await params).id }, include: { group: true } })
  if (!list) notFound()
  const { rows, page, pages } = await listItems(list.id, { q, page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = (p: number) => `/admin/price-lists/${list.id}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`, seesCost = hasPermission(user, 'stockValue.view')
  return <><div className="page-head"><div><h1><bdi>{list.name}</bdi></h1><p>{t(list.discountBps ? 'lists.rest.off' : 'lists.rest.normal', { percent: list.discountBps / 100 })}{list.group && <> {t('lists.group', { name: list.group.value })}</>}{!list.active && <> <span className="pill">{t('locations.offState')}</span></>}</p></div><Link className="btn" href="/admin/price-lists">{t('page.priceLists')}</Link></div>
    <ListItems listId={list.id} canEdit={hasPermission(user, 'priceLists.manage')} searched={q} rows={rows.map(({ cost, ...r }) => ({ ...r, cost: seesCost ? cost : null }))} />
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}
  </>
}
