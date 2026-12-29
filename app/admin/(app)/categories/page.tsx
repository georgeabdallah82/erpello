import { Denied } from '@/components/denied'
import { categoryTree } from '@/lib/category-tree'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { CategoriesAdmin } from './categories-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('products.categories') } }
export default async function CategoriesPage() {
  const user = await pageUser('collections.view')
  if (!user) return <Denied />
  const rows = await db.collection.findMany({ select: { id: true, name: true, parentId: true, description: true, _count: { select: { products: true } } } }), of = new Map(rows.map(r => [r.id, r]))
  return <CategoriesAdmin canEdit={hasPermission(user, 'collections.manage')} rows={categoryTree(rows).map(c => ({ ...c, description: of.get(c.id)!.description ?? '', products: of.get(c.id)!._count.products }))} />
}
