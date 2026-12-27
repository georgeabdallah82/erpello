'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Form = { id: string; name: string; phone: string; userId: string; commission: number | null; active: boolean }
const FRESH: Form = { id: '', name: '', phone: '', userId: '', commission: 0, active: true }
export function SalespersonButton({ row, users }: { row?: Form; users: { id: string; name: string }[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<Form | null>(null), [error, setError] = useState(''), set = (next: Partial<Form>) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run('/api/admin/salespeople', f.id ? 'PATCH' : 'POST', { ...f, commission: f.commission ?? 0 }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={row ? 'btn' : 'btn btn-main'} onClick={() => { setError(''); setForm(row ?? FRESH) }}>{t(row ? 'common.edit' : 'people.add')}</button>
    {form && <Dialog title={t(form.id ? 'people.edit' : 'people.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2">
      <div className="field"><label htmlFor="person-name">{t('common.name')}</label><input id="person-name" dir="auto" required minLength={2} maxLength={80} value={form.name} onChange={e => set({ name: e.target.value })} /></div>
      <div className="field"><label htmlFor="person-phone">{t('common.phone')}</label><input id="person-phone" type="tel" dir="ltr" maxLength={40} value={form.phone} onChange={e => set({ phone: e.target.value })} /></div>
      <div className="field"><label htmlFor="person-commission">{t('people.commission')}</label><NumInput id="person-commission" decimals value={form.commission} onValue={commission => set({ commission })} /><small>{t('people.commission.hint')}</small></div>
      <div className="field"><label htmlFor="person-user">{t('people.user')}</label><select id="person-user" value={form.userId} onChange={e => set({ userId: e.target.value })}><option value="">{t('people.user.none')}</option>{users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select><small>{t('people.user.hint')}</small></div></div>
      {form.id && <label className="tick"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('people.active')}<small>{t('people.active.hint')}</small></span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
// Everything of one salesperson goes to another.
export function HandOverButton({ from, others, today }: { from: { id: string; name: string }; others: { id: string; name: string }[]; today: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<{ to: string; past: boolean; since: string } | null>(null), [done, setDone] = useState<{ to: string; customers: number; orders: number; sales: number } | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run('/api/admin/salespeople/handover', 'POST', { from: from.id, to: f.to, since: f.past ? f.since : null }); if (res.ok) { setForm(null); setDone(res.data); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ to: '', past: false, since: `${today.slice(0, 7)}-01` }) }}>{t('people.handover')}</button>
    {form && <Dialog title={t('people.handover')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('people.handover.hint', { name: from.name })}</p>
      <div className="field"><label htmlFor="to-person">{t('people.handover.to')}</label><select id="to-person" required value={form.to} onChange={e => setForm({ ...form, to: e.target.value })}><option value="">{t('common.choose')}</option>{others.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      <label className="tick"><input type="checkbox" checked={form.past} onChange={e => setForm({ ...form, past: e.target.checked })} /><span>{t('people.handover.past')}<small>{t('people.handover.past.hint')}</small></span></label>
      {form.past && <div className="field"><label htmlFor="since">{t('people.handover.since')}</label><input id="since" type="date" required max={today} value={form.since} onChange={e => setForm({ ...form, since: e.target.value })} /></div>}
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !form.to}>{t('people.handover')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {done && <Dialog title={t('people.handover.done')} onClose={() => setDone(null)}><p>{t('people.handover.result', { name: done.to, customers: done.customers, orders: done.orders, sales: done.sales })}</p><div className="row"><button type="button" className="btn btn-main" onClick={() => setDone(null)}>{t('common.close')}</button></div></Dialog>}{confirm}</>
}
