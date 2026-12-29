import { en, type MessageKey } from '@/lib/i18n/en'
import { ar } from '@/lib/i18n/ar'

export type { MessageKey }
export type Locale = 'en' | 'ar'
export const LOCALES: Locale[] = ['en', 'ar']
export const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', ar: 'العربية' }
export const LANGUAGE_COOKIE = 'erpello_lang'
export const isLocale = (value: unknown): value is Locale => value === 'en' || value === 'ar'
export const direction = (locale: Locale) => (locale === 'ar' ? 'rtl' : 'ltr')
export const messagesFor = (locale: Locale): Record<MessageKey, string> => (locale === 'ar' ? ar : en)
export const hasMessage = (key: string): key is MessageKey => Object.hasOwn(en, key)

export type Vars = Record<string, string | number>
export type Translate = (key: MessageKey, vars?: Vars) => string
export function translator(messages: Record<MessageKey, string>): Translate {
  return (key, vars) => messages[key].replace(/\{(\w+)\}/g, (whole, name) => (vars && name in vars ? String(vars[name]) : whole))
}
// Dates, times and numbers: digits are 1 2 3 in both languages (docs/PLAN.md, question 12).
export const formatLocale = (locale: Locale) => (locale === 'ar' ? 'ar-LB-u-nu-latn' : 'en-GB')
export function formatDateTime(value: Date | string, locale: Locale, timeZone: string) {
  return new Intl.DateTimeFormat(formatLocale(locale), { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value))
}
// A day with no time in it (an expiry date): the same day everywhere.
export const formatDay = (value: Date, locale: Locale) => new Intl.DateTimeFormat(formatLocale(locale), { dateStyle: 'medium', timeZone: 'UTC' }).format(value)
// The month a day is in: Dec 2026.
export const formatMonth = (day: string, locale: Locale) => new Intl.DateTimeFormat(formatLocale(locale), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
export const formatDaysLeft = (days: number, locale: Locale) => new Intl.RelativeTimeFormat(formatLocale(locale), { numeric: 'auto' }).format(days, 'day')
