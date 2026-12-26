import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { addressOf, locationList } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { LocationsAdmin } from './locations-admin'

export async function generateMetadata() { return { title: (await getI18n()).t('page.locations') } }
export default async function LocationsPage() {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  return <LocationsAdmin canEdit={hasPermission(user, 'inventory.manage')} rows={(await locationList()).map(l => ({ id: l.id, name: l.name, address: addressOf(l.addressJson), phone: l.phone ?? '', isDefault: l.isDefault, active: l.status === 'ACTIVE' }))} />
}
