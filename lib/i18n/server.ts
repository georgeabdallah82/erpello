import { cookies } from 'next/headers'
import { LANGUAGE_COOKIE, isLocale, messagesFor, translator, type Locale } from '@/lib/i18n'

export async function getLocale(): Promise<Locale> {
  const chosen = (await cookies()).get(LANGUAGE_COOKIE)?.value
  return isLocale(chosen) ? chosen : 'en'
}
export async function getI18n() { const locale = await getLocale(); return { locale, t: translator(messagesFor(locale)) } }
