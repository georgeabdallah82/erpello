import type { Locale } from '@/lib/i18n'


// Money is whole cents everywhere; this is only how it is shown.
export const MAX_CENTS = 100_000_000 // 1,000,000.00: also keeps every amount inside the database's whole-number column
// Written the same way in both languages ($12.50), as in the price boxes. In Arabic text it is kept in one piece, left
// to right, by invisible marks (U+2066 and U+2069).
export function formatMoney(cents: number, locale: Locale, currency = 'USD') {
  const text = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(cents / 100)
  return locale === 'ar' ? `\u2066${text}\u2069` : text
}
