import Link from 'next/link'
import { Board, showsBoard } from '@/components/board'
import { Denied } from '@/components/denied'
import { Filters } from '@/components/filters'
import { ViewSwitch } from '@/components/view-switch'
import { BOARD_SIZE } from '@/lib/board'
import { NoLocation } from '@/components/no-location'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { formatMoney } from '@/lib/money'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { ORDER_PILL } from './pill'

const SIZE = 50, STATUSES = ['DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const
type Query = { status?: string; supplier?: string; page?: string; as?: string }
const COLUMNS = { DRAFT: 'plain', ORDERED: 'wait', PARTIALLY_RECEIVED: 'soon', RECEIVED: 'ok' } as const
export async function generateMetadata() { return { title: (await getI18n()).t('page.purchases') } }
export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), query = await searchParams, status = STATUSES.find(s => s === query.status), board = await showsBoard(query), [suppliers, locations, { timeZone }, today] = await Promise.all([db.supplier.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), openLocations(), getCompanyProfile(), companyToday()])
  const supplier = suppliers.find(s => s.id === query.supplier)?.id ?? '', where = { ...(status ? { status } : {}), ...(supplier ? { supplierId: supplier } : {}) }, total = await db.purchaseOrder.count({ where })
  const pages = Math.max(1, Math.ceil(total / SIZE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(query.page)) || 1))
  const rows = await db.purchaseOrder.findMany({ where, include: { supplier: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { number: 'desc' }], skip: (page - 1) * SIZE, take: SIZE })
  const add = hasPermission(user, 'purchaseOrders.manage') && locations.length > 0 && <Link className="btn btn-main" href={`/admin/purchase-orders/new${supplier ? `?supplier=${supplier}` : ''}`}>{t('purchases.add')}</Link>
  if (board && total) {
    const lists = await Promise.all((Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).map(async s => { const { _count, _sum } = await db.purchaseOrder.aggregate({ where: { status: s }, _count: true, _sum: { totalCost: true } }); return { s, count: _count, sum: _sum.totalCost ?? 0, rows: await db.purchaseOrder.findMany({ where: { status: s }, include: { supplier: { select: { name: true } } }, orderBy: s === 'ORDERED' || s === 'PARTIALLY_RECEIVED' ? [{ expectedOn: { sort: 'asc', nulls: 'last' } }, { number: 'asc' }] : [{ createdAt: 'desc' }, { number: 'desc' }], take: BOARD_SIZE }) } }))
    return <><div className="page-head"><div><h1>{t('page.purchases')}</h1></div><div className="row"><ViewSwitch base="/admin/purchase-orders" list="/admin/purchase-orders?as=list" board />{add}</div></div>{!locations.length && <NoLocation />}
      <Board label={t('page.purchases')} columns={lists.map(({ s, count, sum, rows }) => ({ id: s, title: t(`purchases.status.${s}`), tone: COLUMNS[s], href: `/admin/purchase-orders?status=${s}`, count, sum: formatMoney(sum, locale), cards: rows.map(r => { const late = !!r.expectedOn && day(r.expectedOn) < today && (s === 'ORDERED' || s === 'PARTIALLY_RECEIVED'); return { href: `/admin/purchase-orders/${r.id}`, number: r.number, name: r.supplier?.name ?? t('purchases.noSupplier'), amount: formatMoney(r.totalCost, locale), note: r.expectedOn ? t('board.wanted', { day: formatDay(r.expectedOn, locale) }) : formatDay(r.orderedAt ?? r.createdAt, locale), bad: late, tag: late && t('purchases.late') } }) }))} /></>
  }
  const link = (change: Query) => `/admin/purchase-orders?${new URLSearchParams(Object.entries({ status, supplier, ...change }).flatMap(([k, v]) => (v ? [[k, v]] : [])))}`
  return <><div className="page-head"><div><h1>{t('page.purchases')}</h1><p>{t('purchases.intro')}</p></div><div className="row"><ViewSwitch base="/admin/purchase-orders" list="/admin/purchase-orders?as=list" board={false} />{add}</div></div>
    {!locations.length && <NoLocation />}
    <section className="list"><nav className="tabs" aria-label={t('common.status')}>{[undefined, ...STATUSES].map(s => <Link key={s ?? 'all'} href={link({ status: s ?? '' })} aria-current={s === status ? 'true' : undefined}>{t(s ? `purchases.status.${s}` : 'common.all')}</Link>)}</nav>
    {suppliers.length > 0 && <Filters action="/admin/purchase-orders"><div className="field"><label htmlFor="supplier">{t('products.vendor')}</label><select id="supplier" name="supplier" defaultValue={supplier}><option value="">{t('common.all')}</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>{status && <input type="hidden" name="status" value={status} />}<button className="btn">{t('common.search')}</button></Filters>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('transfers.number')}</th><th>{t('products.vendor')}</th><th className="num">{t('purchases.total')}</th><th>{t('common.date')}</th><th>{t('purchases.expected')}</th><th>{t('common.status')}</th></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><Link href={`/admin/purchase-orders/${r.id}`} className="ltr">{r.number}</Link></td><td>{r.supplier ? <bdi>{r.supplier.name}</bdi> : <span className="muted">{t('purchases.noSupplier')}</span>}</td><td className="num">{formatMoney(r.totalCost, locale)}</td><td>{formatDateTime(r.orderedAt ?? r.createdAt, locale, timeZone)}</td>
      <td>{r.expectedOn && <>{formatDay(r.expectedOn, locale)}{day(r.expectedOn) < today && (r.status === 'ORDERED' || r.status === 'PARTIALLY_RECEIVED') && <div><span className="pill pill-bad">{t('purchases.late')}</span></div>}</>}</td><td><span className={ORDER_PILL[r.status]}>{t(`purchases.status.${r.status}`)}</span></td></tr>)}</tbody></table></div> : <p className="card">{t(status || supplier ? 'purchases.none' : 'purchases.empty')}</p>}
    {pages > 1 && <nav className="pager" aria-label={t('activity.page', { page, pages })}>{page > 1 && <Link className="btn" href={link({ page: String(page - 1) })}>{t('common.previous')}</Link>}<span>{t('activity.page', { page, pages })}</span>{page < pages && <Link className="btn" href={link({ page: String(page + 1) })}>{t('common.next')}</Link>}</nav>}</section>
  </>
}
