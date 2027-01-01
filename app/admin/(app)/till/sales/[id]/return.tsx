'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { BackLines, worthOf, type BackLine } from '@/components/back-lines'
import { useApproval, type Manager } from '@/components/use-approval'
import type { HeldLine } from '@/lib/held-returns-server'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { TENDERS, type Tender } from '@/lib/till'

type Line = BackLine
export function ReturnButton({ sale, lines, paid, managers, rate, held }: { held?: { id: string; lines: HeldLine[]; reason: string; method: string } | null; sale: { id: string; vatIncluded: boolean; account: boolean }; lines: Line[]; paid: string[]; managers: Manager[]; rate: number | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), [error, setError] = useState('')
  const [form, setForm] = useState<{ clientRef: string; counts: Record<string, number>; codes: Record<string, string[]>; damaged: Record<string, boolean>; method: Tender; reason: string } | null>(null), set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const { back, total } = worthOf(lines, form?.counts ?? {}, sale.vatIncluded)
  const ways = TENDERS.filter(m => (m === 'CASH' ? true : m === 'CASH_LBP' ? !!rate : m === 'ACCOUNT' ? sale.account : m === 'POINTS' ? paid.length === 1 && paid[0] === m : paid.includes(m))).filter(m => m === 'POINTS' || paid.some(p => p !== 'POINTS'))
  // One left for later opens as it was written, as far as it still can come back.
  const open = () => { setError(''); const kept = held?.lines.filter(h => lines.some(l => l.id === h.id)) ?? [], by = <T,>(of: (h: HeldLine) => T) => Object.fromEntries(kept.map(h => [h.id, of(h)])); setForm({ clientRef: crypto.randomUUID(), counts: by(h => h.quantity), codes: by(h => h.serials), damaged: by(h => !h.goods && !!lines.find(l => l.id === h.id)?.goods), method: held && ways.includes(held.method as Tender) ? held.method as Tender : paid.length === 1 && ways.includes(paid[0] as Tender) ? paid[0] as Tender : 'CASH', reason: held?.reason ?? '' }) }
  const save = async (e: React.FormEvent, later = false) => {
    e.preventDefault(); const f = form!, res = await send(later ? '/api/admin/till/returns/held' : '/api/admin/till/returns', 'POST', { saleId: sale.id, clientRef: f.clientRef, reason: f.reason, method: f.method, rate, total, lines: back.map(b => ({ id: b.id, quantity: b.quantity, goods: !f.damaged[b.id], serials: f.codes[b.id] })) })
    if (res.ok) { setForm(null); router.refresh() } else { setError(res.error ?? ''); if (res.code === 'CHANGED' || res.code === 'NO_SHIFT') router.refresh() }
  }
  return <><button type="button" className="btn btn-main" onClick={open}>{t(held ? 'returns.held.finish' : 'till.return')}</button>
    {form && <Dialog title={t('till.return')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('till.return.hint')}</p>
      <BackLines lines={lines} value={form} onChange={set} />
      <div className="grid2"><div className="field"><label htmlFor="return-reason">{t('bills.why')}</label><input id="return-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>
        <div className="field"><label htmlFor="return-method">{t('till.giveBack')}</label><select id="return-method" value={form.method} onChange={e => set({ method: e.target.value })}>{ways.map(m => <option key={m} value={m}>{t(`till.method.${m}`)}</option>)}</select></div></div>
      {paid.includes('POINTS') && <p className="muted">{t('points.return')}</p>}<p><strong>{t('till.return.total', { total: formatMoney(total, locale) })}</strong></p>{error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy || !total}>{t('till.return.save')}</button><button type="button" className="btn" disabled={busy || !total} onClick={e => { if (e.currentTarget.form!.reportValidity()) void save(e, true) }}>{t('returns.held.hold')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{approval}</>
}
// It is not needed after all.
export function DropHeldButton({ id }: { id: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [asking, setAsking] = useState(false), [error, setError] = useState('')
  const drop = async () => { const res = await run('/api/admin/till/returns/held', 'DELETE', { id }); if (res.ok) { setAsking(false); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-small" onClick={() => { setError(''); setAsking(true) }}>{t('returns.held.drop')}</button>
    {asking && <Dialog title={t('returns.held.drop')} onClose={() => setAsking(false)}><p>{t('returns.held.drop.body')}</p>{error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button type="button" className="btn btn-danger" disabled={busy} onClick={() => void drop()}>{t('returns.held.drop')}</button><button type="button" className="btn" onClick={() => setAsking(false)}>{t('common.cancel')}</button></div></Dialog>}{confirm}</>
}
