import { redirect } from 'next/navigation'
import { BrandLogo } from '@/components/brand-logo'
import { LanguageSwitch } from '@/components/language-switch'
import { getCurrentUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { ForgetTill } from '@/components/till-kept'
import { LoginForm } from './login-form'

export async function generateMetadata() { return { title: (await getI18n()).t('login.title') } }
export default async function LoginPage() {
  if (await getCurrentUser()) redirect('/admin')
  const { locale, t } = await getI18n()
  return <main className="door"><BrandLogo locale={locale} name={t('app.name')} /><LoginForm /><ForgetTill /><LanguageSwitch /></main>
}
