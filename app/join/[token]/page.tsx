import { BrandLogo } from '@/components/brand-logo'
import { LanguageSwitch } from '@/components/language-switch'
import { readLink } from '@/lib/control/people'
import { getI18n } from '@/lib/i18n/server'
import { JoinForm } from './join-form'

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, { locale, t } = await getI18n(), link = await readLink(token)
  const vars = link ? { company: link.company, email: link.email } : undefined
  return <main className="door"><BrandLogo locale={locale} name={t('app.name')} />
    {link ? <div className="door-card">
      <h1>{t(link.kind === 'join' ? 'join.title' : 'join.reset.title', vars)}</h1>
      <p>{t(link.kind === 'reset' ? 'join.reset.body' : link.known ? 'join.known' : 'join.new', vars)}</p>
      <JoinForm token={token} email={link.email} choosing={link.kind === 'reset' || !link.known} submit={t(link.kind === 'join' ? 'join.submit' : 'join.reset.submit')} />
    </div> : <div className="door-card"><h1>{t('join.dead.title')}</h1><p>{t('join.dead.body')}</p></div>}
    <LanguageSwitch /></main>
}
