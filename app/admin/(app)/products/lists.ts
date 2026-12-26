import { db } from '@/lib/prisma'

// What the product page offers to choose from.
export async function editorLists() {
  const [categories, fields, vendors, brands] = await Promise.all([
    db.collection.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    db.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true, type: true }, orderBy: { name: 'asc' } }),
    db.product.findMany({ where: { vendor: { not: null } }, distinct: ['vendor'], select: { vendor: true }, orderBy: { vendor: 'asc' }, take: 300 }),
    db.product.findMany({ where: { brand: { not: null } }, distinct: ['brand'], select: { brand: true }, orderBy: { brand: 'asc' }, take: 300 }),
  ])
  return { categories, fields, vendors: vendors.map(v => v.vendor!).filter(Boolean), brands: brands.map(b => b.brand!).filter(Boolean) }
}
