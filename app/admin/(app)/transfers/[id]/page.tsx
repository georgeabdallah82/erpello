import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { measureOf } from '@/lib/measures'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { TransferForm } from '../transfer-form'

export async function generateMetadata() { return { title: (await getI18n()).t('transfers.transfer') } }
export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('transfers.view')
  if (!user) return <Denied />
  const { locale } = await getI18n(), x = await db.inventoryTransfer.findUnique({ where: { id: (await params).id }, include: { items: true, fromLocation: true, toLocation: true } })
  if (!x) notFound()
  const ids = x.items.map(i => i.productId)
  const [products, shelf, { timeZone }, open] = await Promise.all([db.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true, measure: true, variants: { select: { id: true, name: true, sku: true } } } }), db.inventoryItem.findMany({ where: { productId: { in: ids }, locationId: x.fromLocationId } }), getCompanyProfile(), openLocations()])
  const lines = x.items.map(i => {
    const p = products.find(y => y.id === i.productId), v = p?.variants.find(y => y.id === i.variantId), s = shelf.find(y => y.productId === i.productId && y.variantId === i.variantId)
    return { measure: measureOf(p?.measure), id: i.id, productId: i.productId, variantId: i.variantId, name: p?.name ?? '', size: v?.name ?? null, sku: v?.sku ?? p?.sku ?? '', quantity: i.quantity as number | null, received: i.received as number | null, free: s ? s.quantity - s.reserved : 0 }
  }).sort((a, b) => a.name.localeCompare(b.name) || (a.size ?? '').localeCompare(b.size ?? ''))
  const at = (d: Date | null) => (d ? formatDateTime(d, locale, timeZone) : null)
  // Its own two places are always in the list, also when one was turned off since.
  const locations = [...open, ...[x.fromLocation, x.toLocation].filter(l => !open.some(o => o.id === l.id)).map(l => ({ id: l.id, name: l.name }))]
  return <TransferForm key={x.updatedAt.toISOString()} locations={locations} canEdit={hasPermission(user, 'transfers.manage')} transfer={{ id: x.id, reference: x.reference, status: x.status, updatedAt: x.updatedAt.toISOString(), fromId: x.fromLocationId, toId: x.toLocationId, notes: x.notes ?? '', lines, created: at(x.createdAt)!, sent: at(x.shippedAt), received: at(x.receivedAt) }} />
}
