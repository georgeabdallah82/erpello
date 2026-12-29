import type { Say } from '@/components/paper'
import { printedLabel } from '@/lib/lists'
import { formatMoney } from '@/lib/money'
import type { TaxPart } from '@/lib/vat'

// The VAT of a document, as it is written on it: one row, or, with several taxes, one for each with the amount it is on.
export const taxRows = ({ t, locale }: Pick<Say, 't' | 'locale'>, parts: TaxPart[]): [string, string][] =>
  parts.map(p => [parts.length > 1 ? t('taxes.on', { tax: printedLabel(t, p), amount: formatMoney(p.on, locale) }) : printedLabel(t, p), formatMoney(p.vat, locale)])
