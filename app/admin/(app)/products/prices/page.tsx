import { Denied } from '@/components/denied'
import { LAST_PRICE_CHANGE_KEY, type PriceUndo } from '@/lib/bulk-prices'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { categories } from '@/lib/categories-server'
import { db } from '@/lib/prisma'
import { PriceForm } from './price-form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.prices') } }
export default async function PricesPage() {
  if (!await pageUser('products.manage')) return <Denied />
  const { t, locale } = await getI18n()
  const [tree, vendors, last, profile] = await Promise.all([
    categories(),
    db.product.findMany({ where: { vendor: { not: null }, status: { not: 'ARCHIVED' } }, distinct: ['vendor'], select: { vendor: true }, orderBy: { vendor: 'asc' } }),
    db.setting.findUnique({ where: { key: LAST_PRICE_CHANGE_KEY } }), getCompanyProfile(),
  ])
  const undo = last ? JSON.parse(last.value) as PriceUndo : null
  return <><div className="page-head"><div><h1>{t('page.prices')}</h1><p>{t('prices.intro')}</p></div></div>
    <PriceForm categories={tree.map(c => ({ id: c.id, name: c.path }))} vendors={vendors.map(v => v.vendor!)} last={undo && { when: formatDateTime(undo.at, locale, profile.timeZone), by: undo.by, count: undo.items.length }} /></>
}
