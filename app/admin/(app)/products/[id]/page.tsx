import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { measureOf } from '@/lib/measures'
import { pageUser } from '@/lib/page'
import { VAT } from '@/lib/lists'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { offersFor } from '@/lib/supplier-prices'
import { Offers } from '@/components/offers'
import { usedProducts } from '@/lib/product-usage'
import { parseOptionJson } from '@/lib/variant-plan'
import { ProductEditor } from '../product-editor'
import { editorLists } from '../lists'
import { History } from '@/components/record'

export async function generateMetadata() { return { title: (await getI18n()).t('products.product') } }
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('products.view')
  if (!user) return <Denied />
  const p = await db.product.findUnique({ where: { id: (await params).id }, include: { images: { orderBy: { sortOrder: 'asc' } }, variants: { orderBy: { id: 'asc' } }, packs: { orderBy: { size: 'asc' }, select: { name: true, size: true } }, codes: { orderBy: [{ packName: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }] }, tags: true, collections: true, metafields: true } })
  if (!p) notFound()
  const canEdit = hasPermission(user, 'products.manage')
  const used = (await usedProducts(db, [p.id])).size > 0
  // What it costs is only for people who manage products.
  const { t, locale } = await getI18n(), offers = hasPermission(user, 'purchaseOrders.view') ? await offersFor(p.id) : []
  return <><ProductEditor key={p.id} used={used} canEdit={canEdit} seesStock={hasPermission(user, 'inventory.view')} {...await editorLists()} initial={{
    id: p.id, updatedAt: p.updatedAt.toISOString(), name: p.name, sku: p.sku, measure: measureOf(p.measure), barcode: p.barcode ?? '', description: p.description ?? '', brand: p.brand ?? '', vendor: p.vendor ?? '', productType: p.productType ?? '',
    basePrice: p.basePrice, compareAtPrice: p.compareAtPrice, costPrice: canEdit ? p.costPrice : null, status: p.status, weight: p.weight, weightUnit: p.weightUnit ?? 'kg',
    taxId: p.taxId ?? VAT, trackInventory: p.trackInventory, serials: p.serials, continueSellingWhenOutOfStock: p.continueSellingWhenOutOfStock, requiresShipping: p.requiresShipping,
    photos: p.images.map(i => i.url), tags: p.tags.map(x => x.value).join(', '), categoryIds: p.collections.map(c => c.collectionId), fields: Object.fromEntries(p.metafields.map(m => [m.definitionId, m.value])), packs: p.packs.map(k => ({ ...k, key: k.name })), codes: p.codes.map(c => ({ key: c.code, code: c.code, of: c.variantId ?? '', on: c.packName ?? '' })),
    variants: p.variants.map(v => ({ key: v.id, id: v.id, name: v.name, sku: v.sku, barcode: v.barcode ?? '', optionJson: v.optionJson, options: parseOptionJson(v.optionJson), price: v.price, compareAtPrice: v.compareAtPrice, costPrice: canEdit ? v.costPrice : null })),
  }} />{offers.length > 0 && <Offers t={t} locale={locale} offers={offers} measure={p.measure} />}<History about={[{ entity: 'Product', id: p.id }]} /></>
}
