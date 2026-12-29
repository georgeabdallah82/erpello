import { Denied } from '@/components/denied'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { tillScreen } from '@/lib/till-screen-server'
import { ScreenForm } from './form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.tillScreen') } }
export default async function TillScreenPage() {
  if (!await pageUser('pos.approve')) return <Denied />
  const { t } = await getI18n(), start = await tillScreen()
  return <><div className="page-head"><div><h1>{t('page.tillScreen')}</h1><p>{t('tillScreen.intro')}</p></div></div><ScreenForm key={JSON.stringify(start)} start={start} /></>
}
