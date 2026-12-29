import { ChevronDown, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { DownloadButton } from '@/components/download-button'
import { categories as allCategories } from '@/lib/categories-server'
import { INSIDE, above, deepest } from '@/lib/category-tree'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { per } from '@/lib/measures'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { productFilter } from '@/lib/product-filter'
import { PRODUCT_STATUSES } from '@/lib/product-input'
import { ProductList } from './product-list'
import { sees } from '@/lib/auth'

const SIZES = [50, 25, 100], SORTS = { name: 'name', sku: 'sku', price: 'basePrice', added: 'createdAt' } as const
type Sort = keyof typeof SORTS
type Query = { q?: string; status?: string; category?: string; page?: string; sort?: string; down?: string; size?: string }
export async function generateMetadata() { return { title: (await getI18n()).t('products.title') } }
export default async function ProductsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('products.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, canEdit = hasPermission(user, 'products.manage')
  const tree = await allCategories(), { q, status, category, where: base, exact } = productFilter({ ...query, category: tree.find(c => c.id === query.category)?.id })
  const sort = (Object.keys(SORTS) as Sort[]).find(s => s === query.sort) ?? 'name', down = query.down === '1', size = SIZES.find(n => n === Number(query.size)) ?? SIZES[0]
  const [counted, inEach, { timeZone }] = await Promise.all([db.product.groupBy({ by: ['status'], where: base, _count: { _all: true } }), db.collectionProduct.groupBy({ by: ['collectionId'], _count: { _all: true } }), getCompanyProfile()])
  const count = (s?: string) => counted.reduce((n, c) => n + (!s || c.status === s ? c._count._all : 0), 0), many = new Map(inEach.map(c => [c.collectionId, c._count._all]))
  const total = count(status), pages = Math.max(1, Math.ceil(total / size)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const rows = await db.product.findMany({ where: exact, orderBy: [{ [SORTS[sort]]: down ? 'desc' : 'asc' }, { id: 'asc' }], skip: (page - 1) * size, take: size, select: { id: true, name: true, sku: true, status: true, basePrice: true, measure: true, createdAt: true, images: { select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 }, variants: { select: { price: true } }, collections: { select: { collectionId: true } } } })
  const link = (change: Partial<Record<keyof Query, string>>) => {
    const next = new URLSearchParams(Object.entries({ q, status: status ?? '', category, sort: sort === 'name' ? '' : sort, down: down ? '1' : '', size: size === SIZES[0] ? '' : String(size), ...change }).filter(([, v]) => v))
    return `/admin/products${next.size ? `?${next}` : ''}`
  }
  // The other way round when it is sorted by this already. What was added last comes first.
  const sorts = Object.fromEntries((Object.keys(SORTS) as Sort[]).map(s => [s, { href: link({ sort: s === 'name' ? '' : s, down: (s === sort ? !down : s === 'added') ? '1' : '' }), now: s !== sort ? undefined : down ? 'descending' as const : 'ascending' as const }])) as Record<Sort, { href: string; now?: 'ascending' | 'descending' }>
  const places = (ids: string[]) => deepest(tree, ids).map(id => tree.find(c => c.id === id)!).filter(Boolean).map(c => { const [main, ...inside] = c.path.split(INSIDE); return { main, inside: inside.join(INSIDE) } })
  const day = (at: Date) => formatDay(new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone }).format(at)}T00:00:00Z`), locale)
  // The main ones, and what is inside those on the way to the chosen one.
  const open = category ? [category, ...above(tree, category)] : [], branches = tree.filter(c => !c.parentId || open.includes(c.parentId))
  return <><div className="page-head"><div><h1>{t('products.title')}</h1><p>{t('products.intro')}</p></div>{canEdit && <div className="row">{total > 0 && <DownloadButton url={link({}).replace('/admin/', '/api/admin/').replace('/products', '/products/export')} label={t('import.export')} />}<Link className="btn btn-main" href="/admin/products/new">{t('products.add')}</Link></div>}</div>
    <div className={tree.length ? 'browse' : undefined}>{tree.length > 0 && <nav className="tree" aria-label={t('products.tree')}><h2>{t('products.categories')}</h2><ul>
      <li><Link href={link({ category: '' })} aria-current={category ? undefined : 'true'}>{t('products.tree.all')}</Link></li>
      {branches.map(c => { const holds = tree.some(x => x.parentId === c.id); return <li key={c.id} style={{ paddingInlineStart: c.depth * 14 }}><Link href={link({ category: c.id })} aria-current={c.id === category ? 'true' : undefined}>{holds ? open.includes(c.id) ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight className="flip" size={14} aria-hidden="true" /> : <i />}<bdi>{c.name}</bdi><span className="muted">{many.get(c.id) ?? 0}</span></Link></li> })}</ul></nav>}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{([undefined, ...PRODUCT_STATUSES]).map(s => <Link key={s ?? 'ALL'} href={link({ status: s ?? '' })} aria-current={s === status ? 'true' : undefined}>{t(s ? `products.status.${s}` : 'common.all')} <span className="muted">{count(s)}</span></Link>)}</nav>
    <Filters action="/admin/products">
      <div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" defaultValue={q} placeholder={t('products.search.hint')} /></div>
      {tree.length > 0 && <div className="field no-tree"><label htmlFor="category">{t('products.category')}</label><select id="category" name="category" defaultValue={category}><option value="">{t('common.all')}</option>{tree.map(c => <option key={c.id} value={c.id}>{c.path}</option>)}</select></div>}
      {status && <input type="hidden" name="status" value={status} />}{sort !== 'name' && <input type="hidden" name="sort" value={sort} />}{down && <input type="hidden" name="down" value="1" />}
      <div className="field"><label htmlFor="size">{t('products.perPage')}</label><select id="size" name="size" defaultValue={size}>{[...SIZES].sort((a, b) => a - b).map(n => <option key={n} value={n}>{n}</option>)}</select></div>
      <button className="btn">{t('common.search')}</button>
    </Filters>
    {rows.length ? <ProductList key={link({ page: String(page) })} sorts={sorts} canEdit={canEdit} canLabel={hasPermission(user, 'inventory.view') && sees(user, 'labels')} categories={tree.map(c => ({ id: c.id, name: c.path }))} rows={rows.map(r => ({ per: per(t, r.measure), id: r.id, name: r.name, sku: r.sku, status: r.status, added: day(r.createdAt), photo: r.images[0]?.url ?? null, prices: r.variants.length ? r.variants.map(v => v.price ?? r.basePrice) : [r.basePrice], variants: r.variants.length, categories: places(r.collections.map(c => c.collectionId)) }))} />
      : <p className="card">{t(q || category || status ? 'products.noMatch' : 'products.empty')}</p>}
    {total > 0 && <nav className="pager" aria-label={t('activity.page', { page, pages })}><span className="muted pager-of">{t('products.shown', { from: ((page - 1) * size + 1).toLocaleString('en'), to: Math.min(total, page * size).toLocaleString('en'), total: total.toLocaleString('en') })}</span>{pages > 1 && <>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</>}</nav>}</section></div>
  </>
}
