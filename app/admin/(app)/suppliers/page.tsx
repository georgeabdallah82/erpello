import Link from 'next/link'
import { Denied } from '@/components/denied'
import { isLocale } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { supplierList, supplierTypes } from '@/lib/suppliers'
import { SuppliersAdmin } from './suppliers-admin'

type Query = { q?: string; type?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('page.suppliers') } }
export default async function SuppliersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, q = String(query.q ?? '').trim().slice(0, 120), types = await supplierTypes(), type = types.find(x => x === query.type) ?? ''
  const { rows, page, pages } = await supplierList({ q, type, page: Math.trunc(Number(query.page)) || 1, size: 50 }), link = (p: number) => `/admin/suppliers?${new URLSearchParams({ ...(q ? { q } : {}), ...(type ? { type } : {}), page: String(p) })}`
  return <><SuppliersAdmin canOwe={hasPermission(user, 'payables.view')} canEdit={hasPermission(user, 'purchaseOrders.manage')} searched={q} types={types} type={type} rows={rows.map(s => ({ id: s.id, name: s.name, type: s.type ?? '', contact: s.contact ?? '', phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', vatNumber: s.vatNumber ?? '', vatPercent: s.vatBps / 100, paymentDays: s.paymentDays, language: isLocale(s.language) ? s.language : 'en', notes: s.notes ?? '', active: s.active, products: s._count.products, open: s._count.purchaseOrders }))} />
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link(page - 1)}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link(page + 1)}>{t('common.next')}</Link>}</nav>}
  </>
}
