import Link from 'next/link'
import { getI18n } from '@/lib/i18n/server'

// Stock is always somewhere, so a new company names its first location before anything else here.
export async function NoLocation() {
  const { t } = await getI18n()
  return <section className="card"><p>{t('locations.first')}</p><div className="row"><Link className="btn btn-main" href="/admin/locations">{t('page.locations')}</Link></div></section>
}
