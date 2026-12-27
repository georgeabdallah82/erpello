import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { Delta } from '@/components/delta'
import { NoLocation } from '@/components/no-location'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, formatDay } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { qty } from '@/lib/measures'
import { ordersHolding } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { StockItem } from './stock-item'
import { RecordPage } from '@/components/record'

const HISTORY = 100
export async function generateMetadata() { return { title: (await getI18n()).t('page.stock') } }
export default async function StockItemPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n()
  const p = await db.product.findUnique({ where: { id: (await params).id }, select: { id: true, name: true, sku: true, measure: true, trackInventory: true, variants: { select: { id: true, name: true, sku: true }, orderBy: { id: 'asc' } } } })
  if (!p) notFound()
  const [locations, shelf, { timeZone }, holding] = await Promise.all([openLocations(), db.inventoryItem.findMany({ where: { productId: p.id }, include: { location: { select: { name: true } } } }), getCompanyProfile(), hasPermission(user, 'orders.view') ? ordersHolding(p.id) : []])
  const moves = await db.inventoryMovement.findMany({ where: { inventory: { productId: p.id } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: HISTORY })
  // What each movement came from, and who made it.
  const refs = (kind: string) => moves.flatMap(m => (m.referenceId?.startsWith(`${kind}:`) ? [m.referenceId.slice(kind.length + 1)] : []))
  const [transfers, takes, batches, deliveries, returns, invoices, credits, sales, backs, serials, people] = await Promise.all([
    db.inventoryTransfer.findMany({ where: { id: { in: refs('transfer') } }, select: { id: true, reference: true } }), db.stockTake.findMany({ where: { id: { in: [...refs('stocktake'), ...refs('opening')] } }, select: { id: true, number: true } }),
    db.stockBatch.findMany({ where: { id: { in: refs('batch') } }, select: { id: true, lot: true } }), db.purchaseReceipt.findMany({ where: { id: { in: refs('purchase') } }, select: { id: true, purchaseOrder: { select: { id: true, number: true } } } }),
    db.supplierReturn.findMany({ where: { id: { in: refs('supplierreturn') } }, select: { id: true, number: true, billId: true } }),
    db.customerInvoice.findMany({ where: { id: { in: refs('invoice') } }, select: { id: true, number: true } }), db.creditNote.findMany({ where: { id: { in: refs('creditnote') } }, select: { id: true, number: true } }), db.order.findMany({ where: { id: { in: refs('sale') } }, select: { id: true, orderNumber: true } }), db.returnRequest.findMany({ where: { id: { in: refs('salereturn') } }, select: { id: true, number: true, orderId: true } }), db.serialNumber.findMany({ where: { id: { in: refs('serial') } }, select: { id: true, code: true } }),
    db.user.findMany({ where: { id: { in: moves.flatMap(m => m.actorId ?? []) } }, select: { id: true, name: true } }),
  ])
  const from = new Map<string, { href: string; label: string }>([...transfers.map(x => [`transfer:${x.id}`, { href: `/admin/transfers/${x.id}`, label: x.reference }] as const), ...deliveries.map(x => [`purchase:${x.id}`, { href: `/admin/purchase-orders/${x.purchaseOrder.id}`, label: x.purchaseOrder.number }] as const), ...serials.map(x => [`serial:${x.id}`, { href: `/admin/serials/${x.id}`, label: x.code }] as const), ...invoices.map(x => [`invoice:${x.id}`, { href: `/admin/invoices/${x.id}`, label: x.number }] as const), ...credits.map(x => [`creditnote:${x.id}`, { href: `/admin/credit-notes/${x.id}`, label: x.number }] as const), ...sales.map(x => [`sale:${x.id}`, { href: `/admin/till/sales/${x.id}`, label: x.orderNumber }] as const), ...backs.map(x => [`salereturn:${x.id}`, { href: `/admin/till/sales/${x.orderId}`, label: x.number ?? '' }] as const), ...returns.map(x => [`supplierreturn:${x.id}`, { href: `/admin/bills/${x.billId}`, label: x.number }] as const), ...batches.map(x => [`batch:${x.id}`, { href: `/admin/batches?view=all&q=${encodeURIComponent(x.lot)}`, label: x.lot }] as const), ...takes.flatMap(x => ['stocktake', 'opening'].map(k => [`${k}:${x.id}`, { href: `/admin/stock-takes/${x.id}`, label: x.number }] as const))])
  const units = p.variants.length ? p.variants.map(v => ({ variantId: v.id as string | null, size: v.name as string | null, sku: v.sku })) : [{ variantId: null, size: null, sku: p.sku }]
  // Stock from before the product had sizes, or from before it stopped being counted.
  if (p.variants.length && shelf.some(s => !s.variantId && s.quantity)) units.unshift({ variantId: null, size: t('stock.noSize'), sku: p.sku })
  const rows = units.flatMap(u => locations.map(l => { const s = shelf.find(x => x.variantId === u.variantId && x.locationId === l.id); return { ...u, productId: p.id, locationId: l.id, location: l.name, onHand: s?.quantity ?? 0, reserved: s?.reserved ?? 0, low: s?.lowStockThreshold ?? null } }))
  const sizeOf = new Map(shelf.map(s => [s.id, { size: p.variants.find(v => v.id === s.variantId)?.name ?? null, location: s.location.name }])), who = new Map(people.map(x => [x.id, x.name]))
  const sum = (pick: (r: typeof rows[number]) => number) => qty(t, rows.reduce((n, r) => n + pick(r), 0), p.measure)
  return <RecordPage title={<h1><bdi>{p.name}</bdi></h1>} sub={<span className="ltr">{p.sku}</span>} actions={hasPermission(user, 'products.view') && <Link className="btn" href={`/admin/products/${p.id}`}>{t('stock.toProduct')}</Link>} shortcuts={p.trackInventory ? [{ label: t('stock.onHand'), value: sum(r => r.onHand) }, { label: t('stock.reserved'), value: sum(r => r.reserved) }, { label: t('stock.free'), value: sum(r => r.onHand - r.reserved) }] : []}>
    {!p.trackInventory && <p className="note">{t('stock.untracked')}</p>}
    {!locations.length ? <NoLocation /> : (p.trackInventory || rows.some(r => r.onHand)) && <StockItem measure={p.measure} rows={rows} canEdit={hasPermission(user, 'inventory.manage')} sizes={p.variants.length > 0} />}
    {holding.length > 0 && <section className="card"><h2>{t('orders.holding')}</h2><div className="table-wrap"><table><thead><tr><th>{t('orders.order')}</th><th>{t('invoices.customer')}</th>{p.variants.length > 0 && <th>{t('stock.size')}</th>}<th>{t('orders.wanted')}</th><th className="num">{t('orders.held')}</th><th className="num">{t('orders.waitingFor')}</th></tr></thead><tbody>{holding.map(h => <tr key={`${h.id}:${h.size}`}><td><Link className="ltr" href={`/admin/orders/${h.id}`}>{h.number}</Link></td><td><bdi>{h.customer}</bdi></td>{p.variants.length > 0 && <td><bdi>{h.size}</bdi></td>}<td>{h.wantedOn ? formatDay(h.wantedOn, locale) : '–'}</td><td className="num">{qty(t, h.reserved, p.measure)}</td><td className="num">{h.waiting ? <strong className="bad">{qty(t, h.waiting, p.measure)}</strong> : '–'}</td></tr>)}</tbody></table></div></section>}
    <section className="card"><h2>{t('stock.history')}</h2>
      {moves.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.date')}</th>{p.variants.length > 0 && <th>{t('stock.size')}</th>}<th>{t('stock.location')}</th><th>{t('stock.what')}</th><th className="num">{t('stock.quantity')}</th><th>{t('activity.who')}</th></tr></thead><tbody>{moves.map(m => {
        const source = m.referenceId ? from.get(m.referenceId) : undefined, at = sizeOf.get(m.inventoryId)
        const what = m.type === 'ADJUSTMENT' && m.referenceId?.startsWith('transfer:') ? 'stock.move.missing' as const : m.referenceId?.startsWith('opening:') ? 'stock.move.opening' as const : m.referenceId?.startsWith('stocktake:') ? 'stock.move.take' as const : m.referenceId?.startsWith('supplierreturn:') ? 'stock.move.toSupplier' as const : `stock.move.${m.type}` as const
        return <tr key={m.id}><td>{formatDateTime(m.createdAt, locale, timeZone)}</td>{p.variants.length > 0 && <td><bdi>{at?.size}</bdi></td>}<td><bdi>{at?.location}</bdi></td><td>{t(what)}{source && <> <Link href={source.href} className="ltr">{source.label}</Link></>}{m.reason && <div className="muted"><bdi>{m.reason}</bdi></div>}</td><td className="num"><Delta t={t} n={m.quantity} measure={p.measure} /></td><td>{m.actorId ? who.get(m.actorId) : t('common.system')}</td></tr>
      })}</tbody></table></div> : <p className="card">{t('stock.history.empty')}</p>}
      {moves.length === HISTORY && <p className="muted">{t('stock.history.more', { count: HISTORY })}</p>}
    </section></RecordPage>
}
