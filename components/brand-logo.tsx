import type { Locale } from '@/lib/i18n'
// The brand files as they are, never redrawn.
export function BrandLogo({ locale, name }: { locale: Locale; name: string }) {
  return <img className="door-logo" src={locale === 'ar' ? '/brand/erpello-arabic-color.svg' : '/brand/erpello-logo-color.svg'} alt={name} />
}
