import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { optionLists } from '@/lib/option-lists-server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { ListsAdmin } from './lists-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('page.optionLists') } }
export default async function OptionListsPage() {
  const user = await pageUser('products.view')
  if (!user) return <Denied />
  return <ListsAdmin canEdit={hasPermission(user, 'products.manage')} rows={await optionLists()} />
}
