import Link from 'next/link'
import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { openLocations } from '@/lib/locations'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { COVER_DAYS, SALES_DAYS, whatToReorder } from '@/lib/reorder'
import { ReorderList } from './reorder-list'

const MAX_ROWS = 500 // as many as one order holds
export async function generateMetadata() { return { title: (await getI18n()).t('page.reorder') } }
export default async function ReorderPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t } = await getI18n(), asked = Number((await searchParams).days), days = COVER_DAYS.find(d => d === asked) ?? 30, [all, locations] = await Promise.all([whatToReorder(days), openLocations()]), rows = all.slice(0, MAX_ROWS)
  return <><div className="page-head"><div><h1>{t('page.reorder')}</h1><p>{t('reorder.intro', { days: SALES_DAYS })}</p></div></div>
    <nav className="tabs" aria-label={t('reorder.cover')}>{COVER_DAYS.map(d => <Link key={d} href={`/admin/reorder?days=${d}`} aria-current={d === days ? 'true' : undefined}>{t('reorder.days', { count: d })}</Link>)}</nav>
    {all.length > MAX_ROWS && <p className="note">{t('labels.more', { count: MAX_ROWS })}</p>}
    {rows.length ? <ReorderList key={rows.map(r => `${r.productId}${r.variantId}${r.suggested}`).join()} rows={rows} place={locations[0]?.name ?? ''} canOrder={locations.length > 0 && hasPermission(user, 'purchaseOrders.manage')} /> : <p className="card">{t('reorder.empty')}</p>}
  </>
}
