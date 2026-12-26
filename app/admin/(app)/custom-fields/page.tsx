import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { FieldsAdmin } from './fields-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('page.fields') } }
export default async function FieldsPage() {
  const user = await pageUser('metafields.view')
  if (!user) return <Denied />
  const rows = await db.metafieldDefinition.findMany({ where: { ownerType: 'PRODUCT' }, select: { id: true, name: true, type: true, _count: { select: { values: true } } }, orderBy: { name: 'asc' } })
  return <FieldsAdmin canEdit={hasPermission(user, 'metafields.manage')} rows={rows.map(({ _count, ...r }) => ({ ...r, used: _count.values }))} />
}
