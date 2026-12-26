'use client'
import { useI18n } from '@/lib/i18n/client'

// Any page that fails, a database that is down included. It says so: Erpello never shows made-up data instead.
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  const { t } = useI18n()
  return <main className="message-page"><h1>{t('error.page.title')}</h1><p>{t('error.page.body')}</p><button type="button" className="btn btn-main" onClick={reset}>{t('error.page.retry')}</button></main>
}
