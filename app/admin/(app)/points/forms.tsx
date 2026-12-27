'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export function PointRules({ start }: { start: { on: boolean; perDollar: number; least: number } }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<{ on: boolean; perDollar: number | null; least: number | null }>(start), [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null), set = (next: Partial<typeof form>) => { setSaid(null); setForm(f => ({ ...f, ...next })) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run('/api/admin/points', 'PATCH', form); setSaid(res.ok ? { bad: false, text: t('common.saved') } : { bad: true, text: res.error ?? '' }); if (res.ok) router.refresh() }
  return <form className="card stack" onSubmit={save}><label className="tick"><input type="checkbox" checked={form.on} onChange={e => set({ on: e.target.checked })} /><span>{t('points.on')}</span></label>
    <div className="grid2"><div className="field"><label htmlFor="points-rate">{t('points.rate')}</label><NumInput id="points-rate" required value={form.perDollar} onValue={perDollar => set({ perDollar })} /><small>{t('points.rate.hint', { percent: form.perDollar ?? 0 })}</small></div><div className="field"><label htmlFor="points-least">{t('points.least')}</label><NumInput id="points-least" required value={form.least} onValue={least => set({ least })} /><small>{t('points.worth')}</small></div></div>
    {said && <p className={said.bad ? 'note note-bad' : 'note'} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button></div>{confirm}</form>
}
export function ChangePoints({ customerId, left }: { customerId: string; left: number }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<{ clientRef: string; take: boolean; points: number | null; reason: string } | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run('/api/admin/points', 'POST', { customerId, clientRef: f.clientRef, reason: f.reason, points: (f.points ?? 0) * (f.take ? -1 : 1) }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-small" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), take: false, points: null, reason: '' }) }}>{t('points.change')}</button>
    {form && <Dialog title={t('points.change')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2"><div className="field"><label htmlFor="points-way">{t('points.what')}</label><select id="points-way" value={form.take ? 'take' : 'give'} onChange={e => setForm({ ...form, take: e.target.value === 'take' })}><option value="give">{t('points.give')}</option>{left > 0 && <option value="take">{t('points.take')}</option>}</select></div>
      <div className="field"><label htmlFor="points-count">{t('points.count')}</label><NumInput id="points-count" required value={form.points} onValue={points => setForm({ ...form, points })} /></div></div><div className="field"><label htmlFor="points-why">{t('bills.why')}</label><input id="points-why" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !form.points}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
