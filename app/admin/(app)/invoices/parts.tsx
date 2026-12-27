import { qty, qtyWords, per, scaleOf } from '@/lib/measures'
import type { Say } from '@/components/paper'
import { formatMoney } from '@/lib/money'
import { packText } from '@/lib/packs'
import { lbpOf, lbpText } from '@/lib/receivables'

type Line = { id: string; description: string; quantity: number; unitPrice: number; total: number; packName?: string | null; packSize?: number | null; measure: string; discountBps?: number; vatAmount: number; left?: number; note?: string | null; serials?: string[] }
// The lines of an invoice or a credit note, the same on the screen and on paper.
export function Lines({ lines, say: { t, locale }, vat }: { lines: Line[]; say: Say; vat: boolean }) {
  const money = (n: number) => formatMoney(n, locale)
  return <table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('bills.price')}</th>{vat && <th className="num">{t('purchases.vat')}</th>}<th className="num">{t('purchases.total')}</th></tr></thead><tbody>{lines.map(l => <tr key={l.id}>
    <td><bdi>{l.description}</bdi>{l.note && <div className="muted"><bdi>{l.note}</bdi></div>}{!!l.serials?.length && <div className="muted">{t('serials.short')} <bdi className="ltr">{l.serials.join(', ')}</bdi></div>}{l.left !== undefined && l.left < l.quantity && <div className="muted">{t('bills.wentBack', { count: qty(t, l.quantity - l.left, l.measure) })}</div>}</td>
    <td className="num">{l.packSize ? <><bdi className="packed">{packText(l.quantity, { packName: l.packName ?? null, packSize: l.packSize, measure: l.measure }, t)}</bdi><div className="muted">{qtyWords(t, l.quantity, l.measure)}</div></> : <bdi>{qty(t, l.quantity, l.measure)}</bdi>}</td>
    <td className="num">{money(l.unitPrice)}{!l.packSize && scaleOf(l.measure) !== 1 && <div className="muted">{per(t, l.measure)}</div>}{!!l.discountBps && <div className="muted">{t('invoices.lineOff', { percent: l.discountBps / 100 })}</div>}</td>{vat && <td className="num">{l.vatAmount ? money(l.vatAmount) : '–'}</td>}<td className="num">{money(l.total)}</td></tr>)}</tbody></table>
}
// `rate`: also in pounds, the VAT too, as a VAT invoice in Lebanon shows it.
export function Totals({ total, vat, vatBps, rate, say: { t, locale }, children }: { total: number; vat: number; vatBps: number; rate: number | null; say: Say; children?: React.ReactNode }) {
  const money = (n: number) => formatMoney(n, locale)
  return <dl className="totals">{vat > 0 && <><div><dt>{t('invoices.net')}</dt><dd>{money(total - vat)}</dd></div><div><dt>{t('invoices.vat', { percent: vatBps / 100 })}</dt><dd>{money(vat)}</dd></div></>}
    {rate ? <>{vat > 0 && <div><dt>{t('invoices.vatPounds')}</dt><dd className="ltr">{lbpText(lbpOf(vat, rate))}</dd></div>}<div><dt>{t('invoices.rateUsed')}</dt><dd className="ltr">{lbpText(rate)}</dd></div><div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(lbpOf(total, rate))}</dd></div></> : null}
    <div><dt>{t('purchases.total')}</dt><dd><strong>{money(total)}</strong></dd></div>{children}</dl>
}
