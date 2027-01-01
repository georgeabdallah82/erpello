import { formatDateTime, type Locale } from '@/lib/i18n'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { share } from '@/lib/packs'
import { taxRows } from '@/lib/tax-rows'
import { taxParts } from '@/lib/vat'
import { lbpOf, lbpText } from '@/lib/receivables'
import type { Way } from '@/lib/till'
import type { Say } from '@/components/paper'

// What a receipt says. No database here: the server writes one for a sale it has, and the till writes the same one while the internet is down.
export type Slip = { locale: Locale; logo: string | null; name: string; under: string[]; title: string; number: string; facts: [string, string][]; lines: { name: string; detail: string; total: string; count: string }[]; gift: string; totals: [string, string][]; paid: [string, string][]; note: string | null }
export type SlipCompany = { name: string; nameAr: string | null; legalName: string | null; address: string | null; addressAr: string | null; phone: string | null; vatNumber: string | null; logoFile: string | null; receiptNote: string | null; timeZone: string }
export const slipCompany = (c: SlipCompany): SlipCompany => ({ name: c.name, nameAr: c.nameAr, legalName: c.legalName, address: c.address, addressAr: c.addressAr, phone: c.phone, vatNumber: c.vatNumber, logoFile: c.logoFile, receiptNote: c.receiptNote, timeZone: c.timeZone })
type Line = { name: string; quantity: number; measure: string; packName: string | null; packSize: number | null; unitPrice: number; totalPrice: number; discount: number; promoName?: string | null; promoOff?: number; serials?: string[]; vatBps: number; vatAmount: number; taxName?: string | null }
type Input = { back?: boolean; number: string; at: Date; facts: [string, string][]; lines: Line[]; discount: number; code: string | null; total: number; vat: number; included: boolean; rate: number | null; paid: { method: string; amount: number; lbp: number | null }[]; points?: number; note?: string }
export function writeSlip({ t, locale }: Pick<Say, 't' | 'locale'>, c: SlipCompany, x: Input): Slip {
  const ar = locale === 'ar', money = (n: number) => formatMoney(n, locale), row = (label: string, value: string): [string, string] => [label, value]
  return { locale, logo: c.logoFile, name: c.legalName || (ar && c.nameAr) || c.name, title: t(x.back ? 'till.slip.return' : x.vat ? 'till.slip.tax' : 'till.slip'), number: x.number,
    under: [(ar && c.addressAr) || c.address, c.phone, c.vatNumber && `${t('company.vatNumber')} ${c.vatNumber}`].filter((v): v is string => !!v),
    facts: [row(t('common.date'), formatDateTime(x.at, locale, c.timeZone)), ...x.facts],
    // What a gift receipt says instead: how many of each, and no prices.
    gift: t('gift.slip'),
    lines: x.lines.map(l => ({ count: l.packSize && l.quantity % l.packSize === 0 ? `${l.quantity / l.packSize} ${l.packName}` : qty(t, l.quantity, l.measure), name: l.name, total: money(l.totalPrice + l.discount), detail: `${l.packSize && l.quantity % l.packSize === 0 ? `${l.quantity / l.packSize} ${l.packName}` : qty(t, l.quantity, l.measure)} \u00d7 ${money(l.packSize && l.quantity % l.packSize ? share(l.unitPrice, 1, l.packSize) : l.unitPrice)}${!x.back && l.promoName ? ` \u00b7 ${l.promoName} -${money(l.promoOff ?? 0)}` : ''}${l.serials?.length ? ` \u00b7 ${t('serials.short')} ${l.serials.join(', ')}` : ''}` })),
    totals: [...(!x.back && x.discount ? [row(x.code ? `${t('till.discount')} (${x.code})` : t('till.discount'), `-${money(x.discount)}`)] : []), ...(x.vat ? [row(t('invoices.net'), money(x.total - x.vat)), ...taxRows({ t, locale }, taxParts(x.lines.map(l => ({ ...l, total: l.totalPrice })), x.included))] : []), row(t('purchases.total'), money(x.total)),
      ...(!x.back && x.rate ? [row(t('invoices.inPounds'), lbpText(lbpOf(x.total, x.rate))), ...(x.vat ? [row(t('invoices.vatPounds'), lbpText(lbpOf(x.vat, x.rate)))] : [])] : [])],
    paid: [...x.paid.map(p => row(`${p.amount < 0 && !x.back ? `${t('till.change')}: ` : ''}${t(`till.method.${p.method as Way}`)}`, p.lbp !== null ? lbpText(Math.abs(p.lbp)) : money(Math.abs(p.amount)))), ...(x.points ? [row(t('points.earned'), x.points.toLocaleString('en-US'))] : [])], note: [x.note, c.receiptNote].filter(Boolean).join('\n') || null }
}
