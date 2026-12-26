import { Denied } from '@/components/denied'
import { labelItems } from '@/lib/barcodes'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { LabelPrinter } from './label-printer'

export async function generateMetadata() { return { title: (await getI18n()).t('page.labels') } }
// ?products=a,b: the ones picked in the product list.
export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ products?: string }> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), products = String((await searchParams).products ?? '').split(',').filter(Boolean).slice(0, 200)
  const [locations, start] = await Promise.all([openLocations(), products.length ? labelItems({ products }) : { items: [] }])
  return <><div className="page-head"><div><h1>{t('page.labels')}</h1><p>{t('labels.intro')}</p></div></div><LabelPrinter start={start.items} locations={locations.map(l => ({ id: l.id, name: l.name }))} canGive={hasPermission(user, 'products.manage')} /></>
}
