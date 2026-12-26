'use client'
import { createContext, useContext, useMemo } from 'react'
import { translator, type Locale, type MessageKey, type Translate } from '@/lib/i18n'

// Only the chosen language is sent to the browser.
const I18n = createContext<{ locale: Locale; t: Translate } | null>(null)
export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Record<MessageKey, string>; children: React.ReactNode }) {
  const value = useMemo(() => ({ locale, t: translator(messages) }), [locale, messages])
  return <I18n.Provider value={value}>{children}</I18n.Provider>
}
export function useI18n() { const value = useContext(I18n); if (!value) throw new Error('useI18n needs I18nProvider'); return value }
