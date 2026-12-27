import { Denied } from '@/components/denied'
import { gatewaySettings } from '@/lib/gateway-server'
import { isTestMerchant } from '@/lib/gateway'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { GatewayForm } from './gateway-form'

export async function generateMetadata() { return { title: (await getI18n()).t('page.onlinePayment') } }
export default async function OnlinePaymentPage() {
  const user = await pageUser('receivables.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), { notify, ...now } = await gatewaySettings(), canEdit = hasPermission(user, 'settings.manage'), state = !now.active ? 'off' : isTestMerchant(now.merchantId) ? 'test' : 'on'
  return <><div className="page-head"><div><h1>{t('page.onlinePayment')} <span className={state === 'on' ? 'pill pill-ok' : state === 'test' ? 'pill pill-wait' : 'pill'}>{t(`gateway.state.${state}`)}</span></h1><p>{t('gateway.intro')}</p></div></div>
    {state === 'test' && <p className="note">{t('gateway.test')}</p>}<GatewayForm now={now} notify={canEdit ? notify : ''} canEdit={canEdit} /></>
}
