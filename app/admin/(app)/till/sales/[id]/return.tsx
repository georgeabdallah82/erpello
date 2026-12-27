'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useApproval, type Manager } from '@/components/use-approval'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { TENDERS, backWorth, type Tender } from '@/lib/till'
import { addLines } from '@/lib/vat'

type Line = { id: string; name: string; quantity: number; totalPrice: number; vatAmount: number; measure: string; left: number; out: string[] }
export function ReturnButton({ sale, lines, paid, managers, rate }: { sale: { id: string; vatIncluded: boolean; account: boolean }; lines: Line[]; paid: string[]; managers: Manager[]; rate: number | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), [error, setError] = useState('')
  const [form, setForm] = useState<{ clientRef: string; counts: Record<string, number>; codes: Record<string, string[]>; damaged: Record<string, boolean>; method: Tender; reason: string } | null>(null), set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const back = lines.map(l => ({ id: l.id, quantity: Math.min(form?.counts[l.id] ?? 0, l.left), l })).filter(b => b.quantity), total = addLines(back.map(b => backWorth(b.l, b.l.quantity - b.l.left, b.quantity)), sale.vatIncluded).total
  const ways = TENDERS.filter(m => (m === 'CASH' ? true : m === 'CASH_LBP' ? !!rate : m === 'ACCOUNT' ? sale.account : m === 'POINTS' ? paid.length === 1 && paid[0] === m : paid.includes(m))).filter(m => m === 'POINTS' || paid.some(p => p !== 'POINTS'))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); const f = form!, res = await send('/api/admin/till/returns', 'POST', { saleId: sale.id, clientRef: f.clientRef, reason: f.reason, method: f.method, rate, total, lines: back.map(b => ({ id: b.id, quantity: b.quantity, goods: !f.damaged[b.id], serials: f.codes[b.id] })) })
    if (res.ok) { setForm(null); router.refresh() } else { setError(res.error ?? ''); if (res.code === 'CHANGED' || res.code === 'NO_SHIFT') router.refresh() }
  }
  return <><button type="button" className="btn btn-main" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), counts: {}, codes: {}, damaged: {}, method: paid.length === 1 && ways.includes(paid[0] as Tender) ? paid[0] as Tender : 'CASH', reason: '' }) }}>{t('till.return')}</button>
    {form && <Dialog title={t('till.return')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('till.return.hint')}</p>
      <div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('bills.left')}</th><th className="num">{t('bills.back')}</th><th>{t('till.damaged')}</th></tr></thead><tbody>{lines.map(l => <tr key={l.id}><td><bdi>{l.name}</bdi>{(form.counts[l.id] ?? 0) > 0 && l.out.length > (form.counts[l.id] ?? 0) && <Serials name={l.name} among={l.out} need={form.counts[l.id]} value={form.codes[l.id] ?? []} onChange={codes => set({ codes: { ...form.codes, [l.id]: codes } })} />}</td><td className="num">{qty(t, l.left, l.measure)}</td><td className="num"><QtyInput measure={l.measure} aria-label={`${t('bills.back')}: ${l.name}`} value={form.counts[l.id] ?? 0} empty={0} onValue={n => set({ counts: { ...form.counts, [l.id]: n ?? 0 } })} /></td><td className="check-cell"><input type="checkbox" aria-label={`${t('till.damaged')}: ${l.name}`} checked={form.damaged[l.id] ?? false} onChange={e => set({ damaged: { ...form.damaged, [l.id]: e.target.checked } })} /></td></tr>)}</tbody></table></div>
      <div className="grid2"><div className="field"><label htmlFor="return-reason">{t('bills.why')}</label><input id="return-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>
        <div className="field"><label htmlFor="return-method">{t('till.giveBack')}</label><select id="return-method" value={form.method} onChange={e => set({ method: e.target.value })}>{ways.map(m => <option key={m} value={m}>{t(`till.method.${m}`)}</option>)}</select></div></div>
      {paid.includes('POINTS') && <p className="muted">{t('points.return')}</p>}<p><strong>{t('till.return.total', { total: formatMoney(total, locale) })}</strong></p>{error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy || !total}>{t('till.return.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{approval}</>
}
