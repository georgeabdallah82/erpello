import type { Prisma } from '@prisma/client'
import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { PRODUCT_STATUSES } from '@/lib/product-input'
import { ProductList } from './product-list'

const SIZE = 50
type Query = { q?: string; status?: string; category?: string; page?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('products.title') } }
export default async function ProductsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('products.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), query = await searchParams, canEdit = hasPermission(user, 'products.manage')
  const q = String(query.q ?? '').trim().slice(0, 120), has = { contains: q, mode: 'insensitive' as const }
  const categories = await db.collection.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } })
  const category = categories.find(c => c.id === query.category)?.id ?? ''
  const base: Prisma.ProductWhereInput = {
    ...(q ? { OR: [{ name: has }, { sku: has }, { barcode: has }, { brand: has }, { vendor: has }, { variants: { some: { OR: [{ sku: has }, { barcode: has }] } } }] } : {}),
    ...(category ? { collections: { some: { collectionId: category } } } : {}),
  }
  const status = PRODUCT_STATUSES.find(s => s === query.status)
  const counted = await db.product.groupBy({ by: ['status'], where: base, _count: { _all: true } })
  const count = (s?: string) => counted.reduce((n, c) => n + (!s || c.status === s ? c._count._all : 0), 0)
  const total = count(status), pages = Math.max(1, Math.ceil(total / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const rows = await db.product.findMany({ where: { ...base, ...(status ? { status } : {}) }, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * SIZE, take: SIZE, select: { id: true, name: true, sku: true, status: true, basePrice: true, images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 }, variants: { select: { price: true } }, collections: { select: { collection: { select: { name: true } } } } } })
  const link = (change: Partial<Record<keyof Query, string>>) => {
    const next = new URLSearchParams(Object.entries({ q, status: status ?? '', category, ...change }).filter(([, v]) => v))
    return `/admin/products${next.size ? `?${next}` : ''}`
  }
  return <><div className="page-head"><div><h1>{t('products.title')}</h1><p>{t('products.intro')}</p></div>{canEdit && <Link className="btn btn-main" href="/admin/products/new">{t('products.add')}</Link>}</div>
    <form className="row filters" action="/admin/products">
      <div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('products.search.hint')} /></div>
      {categories.length > 0 && <div className="field"><label htmlFor="category">{t('products.category')}</label><select id="category" name="category" defaultValue={category}><option value="">{t('common.all')}</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
      {status && <input type="hidden" name="status" value={status} />}
      <button className="btn">{t('common.search')}</button>
    </form>
    <nav className="tabs" aria-label={t('common.status')}>{([undefined, ...PRODUCT_STATUSES]).map(s => <Link key={s ?? 'ALL'} href={link({ status: s ?? '' })} aria-current={s === status ? 'true' : undefined}>{t(s ? `products.status.${s}` : 'common.all')} <span className="muted">{count(s)}</span></Link>)}</nav>
    {rows.length ? <ProductList key={rows.map(r => r.id).join()} canEdit={canEdit} categories={categories} rows={rows.map(r => ({ id: r.id, name: r.name, sku: r.sku, status: r.status, photo: r.images[0]?.url ?? null, prices: r.variants.length ? r.variants.map(v => v.price ?? r.basePrice) : [r.basePrice], variants: r.variants.length, categories: r.collections.map(c => c.collection.name) }))} />
      : <p className="card">{t(q || category || status ? 'products.noMatch' : 'products.empty')}</p>}
    {pages > 1 && <nav className="row" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}
  </>
}
