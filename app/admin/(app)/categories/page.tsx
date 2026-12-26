import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { CategoriesAdmin } from './categories-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('products.categories') } }
export default async function CategoriesPage() {
  const user = await pageUser('collections.view')
  if (!user) return <Denied />
  const rows = await db.collection.findMany({ select: { id: true, name: true, description: true, _count: { select: { products: true } } }, orderBy: { name: 'asc' } })
  return <CategoriesAdmin canEdit={hasPermission(user, 'collections.manage')} rows={rows.map(({ _count, description, ...r }) => ({ ...r, description: description ?? '', products: _count.products }))} />
}
