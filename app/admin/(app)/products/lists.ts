import { categories as categoryTree } from '@/lib/categories-server'
import { taxes } from '@/lib/lists-server'
import { optionLists } from '@/lib/option-lists-server'
import { db } from '@/lib/prisma'

// What the product page offers to choose from.
export async function editorLists() {
  const [categories, fields, vendors, brands, taxList, lists] = await Promise.all([
    categoryTree(),
    db.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true, type: true }, orderBy: { name: 'asc' } }),
    db.supplier.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } }),
    db.product.findMany({ where: { brand: { not: null } }, distinct: ['brand'], select: { brand: true }, orderBy: { brand: 'asc' }, take: 300 }),
    taxes(), optionLists(),
  ])
  return { taxes: taxList, lists, categories, fields, vendors: vendors.map(v => v.name), brands: brands.map(b => b.brand!).filter(Boolean) }
}
