import { Denied } from '@/components/denied'
import { NoLocation } from '@/components/no-location'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { openSuppliers } from '@/lib/suppliers'
import { OrderForm } from '../order-form'

export async function generateMetadata() { return { title: (await getI18n()).t('purchases.add') } }
export default async function NewPurchaseOrderPage({ searchParams }: { searchParams: Promise<{ supplier?: string }> }) {
  if (!await pageUser('purchaseOrders.manage')) return <Denied />
  const { t } = await getI18n(), { supplier } = await searchParams, [locations, suppliers] = await Promise.all([openLocations(), openSuppliers()]), chosen = suppliers.find(s => s.id === supplier)
  return <><div className="page-head"><h1>{t('purchases.add')}</h1></div>{locations.length ? <OrderForm order={null} locations={locations} suppliers={suppliers} chosen={chosen?.id ?? ''} /> : <NoLocation />}</>
}
