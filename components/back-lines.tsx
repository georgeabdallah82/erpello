'use client'
import { QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import { backWorth } from '@/lib/till'
import { addLines } from '@/lib/vat'

// The lines of a sale at the till, to choose what comes back: for a return and for an exchange.
export type BackLine = { id: string; name: string; quantity: number; totalPrice: number; vatAmount: number; measure: string; left: number; out: string[]; goods: boolean }
export type Backs = { counts: Record<string, number>; codes: Record<string, string[]>; damaged: Record<string, boolean> }
export function worthOf(lines: BackLine[], counts: Backs['counts'], included: boolean) {
  const back = lines.map(l => ({ id: l.id, quantity: Math.min(counts[l.id] ?? 0, l.left), l })).filter(b => b.quantity)
  return { back, total: addLines(back.map(b => backWorth(b.l, b.l.quantity - b.l.left, b.quantity)), included).total }
}
export function BackLines({ lines, value, onChange }: { lines: BackLine[]; value: Backs; onChange: (next: Partial<Backs>) => void }) {
  const { t } = useI18n()
  return <div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('bills.left')}</th><th className="num">{t('bills.back')}</th><th>{t('till.damaged')}</th></tr></thead><tbody>{lines.map(l => <tr key={l.id}><td><bdi>{l.name}</bdi>{(value.counts[l.id] ?? 0) > 0 && l.out.length > (value.counts[l.id] ?? 0) && <Serials name={l.name} among={l.out} need={value.counts[l.id]} value={value.codes[l.id] ?? []} onChange={codes => onChange({ codes: { ...value.codes, [l.id]: codes } })} />}</td><td className="num">{qty(t, l.left, l.measure)}</td><td className="num"><QtyInput measure={l.measure} aria-label={`${t('bills.back')}: ${l.name}`} value={value.counts[l.id] ?? 0} empty={0} onValue={n => onChange({ counts: { ...value.counts, [l.id]: n ?? 0 } })} /></td><td className="check-cell">{l.goods && <input type="checkbox" aria-label={`${t('till.damaged')}: ${l.name}`} checked={value.damaged[l.id] ?? false} onChange={e => onChange({ damaged: { ...value.damaged, [l.id]: e.target.checked } })} />}</td></tr>)}</tbody></table></div>
}
