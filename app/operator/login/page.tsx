import { redirect } from 'next/navigation'
import { LoginForm } from '@/app/admin/login/login-form'
import { BrandLogo } from '@/components/brand-logo'
import { LanguageSwitch } from '@/components/language-switch'
import { currentOperator } from '@/lib/control/operators'
import { getI18n } from '@/lib/i18n/server'

export async function generateMetadata() { return { title: (await getI18n()).t('operator.login') } }
export default async function OperatorLoginPage() {
  if (await currentOperator()) redirect('/operator')
  const { locale, t } = await getI18n()
  return <main className="door"><BrandLogo locale={locale} name={t('app.name')} /><LoginForm area="operator" /><LanguageSwitch /></main>
}
