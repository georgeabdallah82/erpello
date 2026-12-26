import Link from 'next/link'
import { getI18n } from '@/lib/i18n/server'

export default async function NotFound() {
  const { t } = await getI18n()
  return <main className="message-page"><h1>{t('error.notFound.title')}</h1><p>{t('error.notFound.body')}</p><Link className="btn btn-main" href="/admin">{t('error.notFound.home')}</Link></main>
}
