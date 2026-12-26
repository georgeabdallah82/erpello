import { Denied } from '@/components/denied'
import { DownloadButton } from '@/components/download-button'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { ImportForm } from './import-form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.import') } }
export default async function ImportPage() {
  const user = await pageUser('products.manage')
  if (!user) return <Denied />
  const { t } = await getI18n()
  return <><div className="page-head"><div><h1>{t('page.import')}</h1><p>{t('import.intro')}</p></div></div>
    <section className="card"><h2>{t('import.export')}</h2><p>{t('import.export.body')}</p><div className="row"><DownloadButton url="/api/admin/products/export" label={t('import.export.all')} /><DownloadButton url="/api/admin/products/export?template=1" label={t('import.template')} /></div></section>
    <ImportForm canAddCategories={hasPermission(user, 'collections.manage')} />
    <section className="card"><h2>{t('import.guide')}</h2><dl className="guide">{(['sku', 'price', 'status', 'lists', 'codes', 'yesNo', 'variants', 'empty', 'photos'] as const).map(k => <div key={k}><dt>{t(`import.guide.${k}`)}</dt><dd>{t(`import.guide.${k}.body`)}</dd></div>)}</dl></section>
  </>
}
