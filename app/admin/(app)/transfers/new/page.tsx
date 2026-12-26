import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { TransferForm } from '../transfer-form'

export async function generateMetadata() { return { title: (await getI18n()).t('transfers.add') } }
export default async function NewTransferPage() {
  if (!await pageUser('transfers.manage')) return <Denied />
  const locations = await openLocations()
  return <TransferForm locations={locations} canEdit transfer={null} />
}
