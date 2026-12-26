import { Denied } from '@/components/denied'
import { customerGroups } from '@/lib/customers'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { priceLists } from '@/lib/price-lists'
import { PriceListsAdmin } from './price-lists-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('page.priceLists') } }
export default async function PriceListsPage() {
  const user = await pageUser('priceLists.view')
  if (!user) return <Denied />
  const [lists, groups] = await Promise.all([priceLists(), customerGroups()])
  return <PriceListsAdmin canEdit={hasPermission(user, 'priceLists.manage')} groups={groups.map(g => ({ id: g.id, name: g.value }))} rows={lists.map(l => ({ id: l.id, name: l.name, discountPercent: l.discountBps / 100, groupId: l.customerTagId ?? '', group: l.group?.value ?? '', active: l.active, items: l._count.items, customers: l._count.customers }))} />
}
