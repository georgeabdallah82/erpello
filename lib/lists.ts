import type { MessageKey, Vars } from '@/lib/i18n'
import type { Permission } from '@/lib/permissions'
import { share } from '@/lib/packs'

// The short lists of Settings: taxes, extra fees, reasons for a discount and ways to deliver. No database here. See docs/decisions/030-lists-till-screen-held-returns.md.
type Translate = (key: MessageKey, vars?: Vars) => string
export const LISTS = ['taxes', 'fees', 'discount-reasons', 'delivery-types'] as const
export type ListKind = typeof LISTS[number]
// What someone needs besides the settings: nobody arranges what they have no part in.
export const LIST_NEEDS: Record<ListKind, Permission | null> = { taxes: null, fees: null, 'discount-reasons': 'pos.approve', 'delivery-types': 'orders.view' }

export type TaxRow = { id: string; name: string | null; printName: string | null; bps: number; active: boolean }
export type FeeRow = { id: string; name: string; amount: number | null; bps: number | null; taxId: string | null; always: boolean; active: boolean }
export type DeliveryTypeRow = { id: string; name: string; price: number | null; active: boolean }
// The company's VAT and the tax with none are always there, first, in the reader's language until they are given a name.
export const VAT = 'vat', EXEMPT = 'exempt'
export const taxName = (t: Translate, x: { id: string; name: string | null }) => x.name ?? t(x.id === EXEMPT ? 'taxes.exempt' : 'taxes.vat')
export const taxLabel = (t: Translate, x: TaxRow) => (x.bps ? `${taxName(t, x)} (${x.bps / 100}%)` : taxName(t, x))
// What a document keeps of it. Empty: Erpello's own words.
export const printed = (x: { name: string | null; printName: string | null }) => x.printName ?? x.name
export const printedLabel = (t: Translate, x: { bps: number; name: string | null }) => x.name ?? (x.bps ? t('invoices.vat', { percent: x.bps / 100 }) : t('taxes.exempt'))
export const taxesToChoose = (taxes: TaxRow[], chosen?: string | null) => taxes.filter(x => x.active || x.id === chosen)
// What a fee comes to on goods worth `on` cents.
export const feeOf = (f: { amount: number | null; bps: number | null }, on: number) => f.amount ?? share(on, f.bps!, 10_000)
