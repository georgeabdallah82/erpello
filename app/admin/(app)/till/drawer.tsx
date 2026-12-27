'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CustomerPicker } from '@/components/customer-picker'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useApproval, type Manager } from '@/components/use-approval'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { centsOf } from '@/lib/receivables'
import type { FoundCustomer } from '@/lib/receivables-server'
import { keptSales } from '@/lib/till-device'
import { MOVEMENTS, type Movement } from '@/lib/till'

const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
// Cash put in the drawer or taken out, not for a sale.
export function CashButton({ managers, rate }: { managers: Manager[]; rate: number | null }) {
  const { t } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), [error, setError] = useState('')
  const [form, setForm] = useState<{ clientRef: string; type: Movement; currency: 'USD' | 'LBP'; amount: number | null; reason: string } | null>(null), set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await send('/api/admin/till/cash', 'POST', form!); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), type: 'PETTY_CASH', currency: 'USD', amount: null, reason: '' }) }}>{t('till.cash')}</button>
    {form && <Dialog title={t('till.cash')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2">
      <div className="field"><label htmlFor="cash-type">{t('till.cash.what')}</label><select id="cash-type" value={form.type} onChange={e => set({ type: e.target.value })}>{MOVEMENTS.map(m => <option key={m} value={m}>{t(`till.move.${m}`)}</option>)}</select></div>
      <div className="field"><label htmlFor="cash-currency">{t('till.currency')}</label><select id="cash-currency" value={form.currency} onChange={e => set({ currency: e.target.value, amount: null })}><option value="USD">{t('till.inDollars')}</option>{rate && <option value="LBP">{t('till.inPounds')}</option>}</select></div>
      <div className="field"><label htmlFor="cash-amount">{t('bills.amount')}</label>{form.currency === 'USD' ? <MoneyInput id="cash-amount" required cents={form.amount} onCents={amount => set({ amount })} /> : <NumInput id="cash-amount" required value={form.amount} onValue={amount => set({ amount })} />}</div>
      <div className="field"><label htmlFor="cash-reason">{t('bills.why')}</label><input id="cash-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div></div>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !form.amount}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{approval}</>
}
const HOW = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER'] as const
// A customer pays what they owe, or a deposit.
export function PaidButton({ rate }: { rate: number | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState(''), [paid, setPaid] = useState<{ id: string; number: string } | null>(null)
  const [form, setForm] = useState<{ clientRef: string; customer: FoundCustomer | null; method: string; amount: number | null; lbp: number | null; ahead: boolean } | null>(null), set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }, pounds = form?.method === 'CASH_LBP'
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run('/api/admin/till/payments', 'POST', { clientRef: f.clientRef, customerId: f.customer?.id, method: f.method, ...(pounds ? { lbp: f.lbp, rate } : { amount: f.amount }), ahead: f.ahead }); if (res.ok) { setPaid(res.data); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setPaid(null); setForm({ clientRef: crypto.randomUUID(), customer: null, method: 'CASH', amount: null, lbp: null, ahead: false }) }}>{t('till.paid')}</button>
    {form && <Dialog title={t('till.paid')} onClose={() => setForm(null)}>{paid ? <><p className="note note-ok" role="status">{t('common.saved')}</p><div className="row"><Link className="btn btn-main" href={`/admin/receipts/${paid.id}`} target="_blank">{t('receive.receipt')} <span className="ltr">{paid.number}</span></Link><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.close')}</button></div></>
      : <><CustomerPicker chosen={form.customer} url="/api/admin/till/customers" onPick={customer => set({ customer })} /><form className="stack" onSubmit={save}><div className="grid2"><div className="field"><label htmlFor="paid-method">{t('bills.method')}</label><select id="paid-method" value={form.method} onChange={e => set({ method: e.target.value })}>{HOW.filter(m => m !== 'CASH_LBP' || rate).map(m => <option key={m} value={m}>{t(`bills.method.${m}`)}</option>)}</select></div>
        <div className="field"><label htmlFor="paid-amount">{t(pounds ? 'receive.lbp' : 'bills.amount')}</label>{pounds ? <><NumInput id="paid-amount" required value={form.lbp} onValue={lbp => set({ lbp })} />{form.lbp && <small>{t('receive.is', { amount: formatMoney(centsOf(form.lbp, rate!), locale) })}</small>}</> : <MoneyInput id="paid-amount" required cents={form.amount} onCents={amount => set({ amount })} />}</div></div>
        <label className="tick"><input type="checkbox" checked={form.ahead} onChange={e => set({ ahead: e.target.checked })} /><span>{t('receive.ahead')}<small>{t('receive.ahead.hint')}</small></span></label>
        <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !form.customer || !(pounds ? form.lbp : form.amount)}>{t('bills.pay.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></>}</Dialog>}{confirm}</>
}
// The drawer is counted before anyone is told what it should hold.
export function CloseButton({ shiftId, managers, rate }: { shiftId: string; managers: Manager[]; rate: number | null }) {
  const { t } = useI18n(), router = useRouter(), { send, busy, approval } = useApproval(managers), [error, setError] = useState(''), [form, setForm] = useState<{ usd: number | null; lbp: number | null; note: string } | null>(null), [unsent, setUnsent] = useState(false)
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await send(`/api/admin/till/shifts/${shiftId}`, 'PATCH', { usd: form!.usd ?? 0, lbp: form!.lbp ?? 0, note: form!.note }); if (res.ok) { localStorage.removeItem(`erpello-till-${shiftId}`); setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-main" onClick={() => { setError(''); if (keptSales().some(s => s.shiftId === shiftId && !s.error)) return setUnsent(true); setForm({ usd: null, lbp: null, note: '' }) }}>{t('till.close')}</button>
    {unsent && <Dialog title={t('till.close')} onClose={() => setUnsent(false)}><p className="note note-bad">{t('till.unsent.close')}</p><div className="row"><Link className="btn btn-main" href="/admin/till">{t('page.till')}</Link><button type="button" className="btn" onClick={() => setUnsent(false)}>{t('common.cancel')}</button></div></Dialog>}
    {form && <Dialog title={t('till.close')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('till.close.hint')}</p><div className="grid2"><div className="field"><label htmlFor="count-usd">{t('till.inDollars')}</label><MoneyInput id="count-usd" required cents={form.usd} onCents={usd => setForm({ ...form, usd })} /></div>
      <div className="field"><label htmlFor="count-lbp">{t('till.inPounds')}</label><NumInput id="count-lbp" disabled={!rate} value={form.lbp} onValue={lbp => setForm({ ...form, lbp })} /></div><div className="field"><label htmlFor="count-note">{t('till.note')}</label><input id="count-note" dir="auto" maxLength={500} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></div></div>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{t('till.close')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{approval}</>
}
