import { taxes } from '@/lib/lists-server'
import { db } from '@/lib/prisma'

// What the product page offers to choose from.
export async function editorLists() {
  const [categories, fields, vendors, brands, taxList] = await Promise.all([
    db.collection.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    db.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true, type: true }, orderBy: { name: 'asc' } }),
    db.supplier.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } }),
    db.product.findMany({ where: { brand: { not: null } }, distinct: ['brand'], select: { brand: true }, orderBy: { brand: 'asc' }, take: 300 }),
    taxes(),
  ])
  return { taxes: taxList, categories, fields, vendors: vendors.map(v => v.name), brands: brands.map(b => b.brand!).filter(Boolean) }
}
