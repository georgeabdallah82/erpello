'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { cleanCode } from '@/lib/codes'
import type { CouponRow } from '@/lib/codes-server'
import { useI18n } from '@/lib/i18n/client'

type Form = Omit<CouponRow, 'used' | 'given'> & { kind: 'percent' | 'amount' }
const FRESH: Form = { id: '', kind: 'percent', code: '', percent: null, amount: null, minTotal: 0, maxUses: null, oncePerCustomer: false, startsOn: '', endsOn: '', active: true }
export function CouponButton({ row }: { row?: CouponRow }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<Form | null>(null), [error, setError] = useState(''), set = (next: Partial<Form>) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run('/api/admin/coupons', f.id ? 'PATCH' : 'POST', { ...f, percent: f.kind === 'percent' ? f.percent : null, amount: f.kind === 'amount' ? f.amount : null }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={row ? 'btn btn-small' : 'btn btn-main'} aria-label={row && `${t('common.edit')}: ${row.code}`} onClick={() => { setError(''); setForm(row ? { ...row, kind: row.amount !== null ? 'amount' : 'percent' } : FRESH) }}>{t(row ? 'common.edit' : 'coupons.add')}</button>
    {form && <Dialog title={t(form.id ? 'coupons.edit' : 'coupons.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2">
      <div className="field"><label htmlFor="code">{t('coupons.code')}</label><input id="code" dir="ltr" required autoComplete="off" minLength={3} maxLength={30} value={form.code} onChange={e => set({ code: cleanCode(e.target.value) })} /><small>{t('coupons.code.hint')}</small></div>
      <div className="field"><label htmlFor="code-kind">{t('coupons.takes')}</label><select id="code-kind" value={form.kind} onChange={e => set({ kind: e.target.value as Form['kind'] })}><option value="percent">{t('coupons.percent')}</option><option value="amount">{t('coupons.amount')}</option></select></div>
      <div className="field"><label htmlFor="code-off">{t(form.kind === 'percent' ? 'coupons.percent' : 'coupons.amount')}</label>{form.kind === 'percent' ? <NumInput id="code-off" required decimals value={form.percent} onValue={percent => set({ percent })} /> : <MoneyInput id="code-off" required cents={form.amount} onCents={amount => set({ amount })} />}</div>
      <div className="field"><label htmlFor="code-min">{t('coupons.min')}</label><MoneyInput id="code-min" cents={form.minTotal} empty={0} onCents={n => set({ minTotal: n ?? 0 })} /></div>
      <div className="field"><label htmlFor="code-from">{t('coupons.from')}</label><input id="code-from" type="date" value={form.startsOn} onChange={e => set({ startsOn: e.target.value })} /></div>
      <div className="field"><label htmlFor="code-to">{t('coupons.to')}</label><input id="code-to" type="date" min={form.startsOn || undefined} value={form.endsOn} onChange={e => set({ endsOn: e.target.value })} /></div>
      <div className="field"><label htmlFor="code-max">{t('coupons.max')}</label><NumInput id="code-max" value={form.maxUses} onValue={maxUses => set({ maxUses })} /><small>{t('coupons.max.hint')}</small></div></div>
      <label className="tick"><input type="checkbox" checked={form.oncePerCustomer} onChange={e => set({ oncePerCustomer: e.target.checked })} /><span>{t('coupons.once')}<small>{t('coupons.once.hint')}</small></span></label>
      <label className="tick"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('coupons.active')}</span></label>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !form.code || !(form.kind === 'percent' ? form.percent : form.amount)}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
