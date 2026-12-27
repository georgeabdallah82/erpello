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
import { RecordPage } from '@/components/record'
import { balanceOf } from '@/lib/payables-server'
import { formatMoney } from '@/lib/money'

type Query = { q?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('asks.title') } }
export default async function SupplierPricesPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Query> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), supplier = await db.supplier.findUnique({ where: { id: (await params).id } })
  if (!supplier) notFound()
  const { rows, page, pages } = await priceList(supplier.id, { q, page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = (p: number) => `/admin/suppliers/${supplier.id}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`
  const usual = await db.storeLocation.findFirst({ where: { status: 'ACTIVE' }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true } })
  const seesBills = hasPermission(user, 'payables.view'), [orders, bills, owes] = await Promise.all([db.purchaseOrder.count({ where: { supplierId: supplier.id } }), seesBills ? db.supplierBill.count({ where: { supplierId: supplier.id, voidedAt: null } }) : 0, seesBills ? balanceOf(db, supplier.id) : null])
  return <RecordPage title={<h1><bdi>{supplier.name}</bdi></h1>} sub={<>{t('asks.title')}{supplier.type && <> · <bdi>{supplier.type}</bdi></>}{supplier.phone && <> · <a className="ltr" href={`tel:${supplier.phone}`}>{supplier.phone}</a></>}</>} actions={<>{hasPermission(user, 'purchaseOrders.manage') && <Link className="btn btn-main" href="/admin/purchase-orders/new">{t('purchases.add')}</Link>}<Link className="btn" href="/admin/suppliers">{t('page.suppliers')}</Link></>} about={[{ entity: 'Supplier', id: supplier.id }]} shortcuts={[{ label: t('page.purchases'), value: orders, href: `/admin/purchase-orders?supplier=${supplier.id}` }, seesBills && { label: t('page.bills'), value: bills, href: `/admin/bills?view=all&supplier=${supplier.id}` }, owes && { label: t(owes.ahead ? 'bills.ahead' : 'bills.toPay'), value: formatMoney(owes.ahead || owes.owed, locale), href: `/admin/payables/${supplier.id}` }]}>
    <PriceList supplierId={supplier.id} locationId={usual?.id ?? ''} canEdit={hasPermission(user, 'purchaseOrders.manage')} searched={q} rows={rows.map(r => ({ ...r, updated: formatDay(r.updatedAt, locale) }))} />
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}
  </RecordPage>
}
