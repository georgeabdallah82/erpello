import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { priceList } from '@/lib/supplier-prices'
import { PriceList } from './price-list'

type Query = { q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('asks.title') } }
export default async function SupplierPricesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), supplier = await db.supplier.findUnique({ where: { id: (await params).id } })
  if (!supplier) notFound()
  const { rows, page, pages } = await priceList(supplier.id, { q, page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = (p: number) => `/admin/suppliers/${supplier.id}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`
  const usual = await db.storeLocation.findFirst({ where: { status: 'ACTIVE' }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true } })
  return <><div className="page-head"><div><h1>{t('asks.title')}</h1><p><bdi>{supplier.name}</bdi>{supplier.type && <span className="muted"> · <bdi>{supplier.type}</bdi></span>}</p></div><Link className="btn" href="/admin/suppliers">{t('page.suppliers')}</Link></div>
    <PriceList supplierId={supplier.id} locationId={usual?.id ?? ''} canEdit={hasPermission(user, 'purchaseOrders.manage')} searched={q} rows={rows.map(r => ({ ...r, updated: formatDay(r.updatedAt, locale) }))} />
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}
  </>
}
