'use client'
import { useRouter } from 'next/navigation'
import { LANGUAGE_COOKIE, LANGUAGE_NAMES } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

export function LanguageSwitch({ className = 'btn btn-quiet btn-small' }: { className?: string }) {
  const { locale } = useI18n(), router = useRouter(), other = locale === 'ar' ? 'en' : 'ar'
  return <button type="button" className={className} lang={other} onClick={() => { document.cookie = `${LANGUAGE_COOKIE}=${other}; path=/; max-age=31536000; samesite=lax`; router.refresh() }}>{LANGUAGE_NAMES[other]}</button>
}
