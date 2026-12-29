import type { Metadata, Viewport } from 'next'
import { IBM_Plex_Sans, IBM_Plex_Sans_Arabic, Sora } from 'next/font/google'
import { direction, messagesFor } from '@/lib/i18n'
import { I18nProvider } from '@/lib/i18n/client'
import { getI18n } from '@/lib/i18n/server'
import './globals.css'

// Sora, the brand's own, for headings and large figures; Plex, made for small text and columns of numbers, for the rest.
const sora = Sora({ subsets: ['latin'], weight: ['600'], variable: '--font-brand' })
const text = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '600'], variable: '--font-latin' })
const plex = IBM_Plex_Sans_Arabic({ subsets: ['arabic'], weight: ['400', '600'], variable: '--font-arabic' })

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n()
  return {
    title: { default: t('app.name'), template: `%s · ${t('app.name')}` },
    robots: { index: false, follow: false },
    icons: { icon: [{ url: '/favicon.ico', sizes: '48x48' }, { url: '/favicon.svg', type: 'image/svg+xml' }], apple: '/apple-touch-icon.png' },
    manifest: '/site.webmanifest',
  }
}
export const viewport: Viewport = { themeColor: '#1D1D22', width: 'device-width', initialScale: 1 }

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { locale } = await getI18n()
  return <html lang={locale} dir={direction(locale)} className={`${sora.variable} ${text.variable} ${plex.variable}`}>
    <body><I18nProvider locale={locale} messages={messagesFor(locale)}>{children}</I18nProvider></body>
  </html>
}
