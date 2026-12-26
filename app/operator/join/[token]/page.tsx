import { JoinForm } from '@/app/join/[token]/join-form'
import { BrandLogo } from '@/components/brand-logo'
import { LanguageSwitch } from '@/components/language-switch'
import { readOperatorLink } from '@/lib/control/operators'
import { getI18n } from '@/lib/i18n/server'

export default async function OperatorJoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, { locale, t } = await getI18n(), email = await readOperatorLink(token)
  return <main className="door"><BrandLogo locale={locale} name={t('app.name')} />
    <div className="door-card">{email ? <><h1>{t('operator.join')}</h1><p>{t('join.new', { email })}</p><JoinForm area="operator" token={token} email={email} choosing submit={t('join.reset.submit')} /></>
      : <><h1>{t('join.dead.title')}</h1><p>{t('operator.dead')}</p></>}</div>
    <LanguageSwitch /></main>
}
