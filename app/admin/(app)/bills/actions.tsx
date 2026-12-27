'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { per, qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { nextShare } from '@/lib/packs'
import { PAYMENT_METHODS, REFUND_METHODS, returnVat, type PaymentMethod } from '@/lib/payables'

const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
// Money paid to a supplier: for one bill, or for whatever is oldest.
export function PayButton({ supplier, owed, bill, today, label }: { supplier: { id: string; name: string }; owed: number; bill?: { id: string; number: string; left: number }; today: string; label?: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy } = useSend()
  const [form, setForm] = useState<{ clientRef: string; amount: number | null; method: PaymentMethod; paidOn: string; reference: string; ahead: boolean } | null>(null), [error, setError] = useState('')
  const open = () => { setError(''); setForm({ clientRef: crypto.randomUUID(), amount: (bill ? bill.left : owed) || null, method: 'CASH', paidOn: today, reference: '', ahead: false }) }
  const set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run('/api/admin/supplier-payments', 'POST', { ...form, supplierId: supplier.id, billId: bill?.id }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={label ? 'btn btn-small' : 'btn btn-main'} aria-label={label} onClick={open}>{t(label ? 'bills.pay.short' : 'bills.pay')}</button>
    {form && <Dialog title={t('bills.pay')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}>
      <p>{bill ? t('bills.pay.bill', { name: supplier.name, number: bill.number, amount: formatMoney(bill.left, locale) }) : owed ? t('bills.pay.owed', { name: supplier.name, amount: formatMoney(owed, locale) }) : t('bills.pay.nothing', { name: supplier.name })}</p>
      <div className="grid2"><div className="field"><label htmlFor="pay-amount">{t('bills.amount')}</label><MoneyInput id="pay-amount" required cents={form.amount} onCents={amount => set({ amount })} /></div>
        <div className="field"><label htmlFor="pay-method">{t('bills.method')}</label><select id="pay-method" value={form.method} onChange={e => set({ method: e.target.value })}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{t(`bills.method.${m}`)}</option>)}</select></div>
        <div className="field"><label htmlFor="pay-day">{t('bills.paidOn')}</label><input id="pay-day" type="date" required max={today} value={form.paidOn} onChange={e => set({ paidOn: e.target.value })} /></div>
        <div className="field"><label htmlFor="pay-ref">{t('bills.payRef')}</label><input id="pay-ref" dir="auto" maxLength={60} value={form.reference} onChange={e => set({ reference: e.target.value })} /></div></div>
      {(form.amount ?? 0) > owed && <label className="tick"><input type="checkbox" checked={form.ahead} onChange={e => set({ ahead: e.target.checked })} /><span>{t('bills.ahead')}<small>{t('bills.ahead.hint')}</small></span></label>}
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !form.amount}>{t('bills.pay.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
  </>
}

// `url`: the bill or the payment that was a mistake.
export function VoidButton({ url, name, body }: { url: string; name: string; body: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [reason, setReason] = useState<string | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(url, 'PATCH', { action: 'void', reason }); if (res.ok) { setReason(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-small btn-danger" aria-label={`${t('bills.void')}: ${name}`} onClick={() => { setError(''); setReason('') }}>{t('bills.void')}</button>
    {reason !== null && <Dialog title={t('bills.void.title', { name })} onClose={() => setReason(null)}><form className="stack" onSubmit={save}><p>{body}</p><div className="field"><label htmlFor="void-reason">{t('bills.reason')}</label><input id="void-reason" dir="auto" required minLength={3} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
      <Problem text={error} /><div className="row"><button className="btn btn-danger" disabled={busy}>{t('bills.void')}</button><button type="button" className="btn" onClick={() => setReason(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}

type Line = { id: string; description: string; unitCost: number; quantity: number; total: number; left: number; measure: string; shelf: { productId: string; variantId: string | null; locationId: string } | null }
// Goods that go back to the supplier. `place`: the location they leave, or null when no stock moves.
export function ReturnGoods({ bill, lines, place }: { bill: { id: string; total: number; vatAmount: number; vatReturned: number }; lines: Line[]; place: string | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy } = useSend(), [error, setError] = useState('')
  const [form, setForm] = useState<{ clientRef: string; counts: Record<string, number>; codes: Record<string, string[]>; reason: string; refund: number; method: string } | null>(null)
  const set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const goods = form ? lines.reduce((n, l) => n + nextShare(l.total, l.quantity - l.left, Math.min(form.counts[l.id] ?? 0, l.left), l.quantity), 0) : 0, vat = returnVat({ billTotal: bill.total, billVat: bill.vatAmount, vatReturned: bill.vatReturned, goods })
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run(`/api/admin/bills/${bill.id}`, 'PATCH', { action: 'return', clientRef: form!.clientRef, reason: form!.reason, lines: lines.map(l => ({ id: l.id, quantity: form!.counts[l.id] ?? 0, serials: form!.codes[l.id] })), refundAmount: form!.refund, refundMethod: form!.method }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), counts: {}, codes: {}, reason: '', refund: 0, method: 'CASH' }) }}>{t('bills.return')}</button>
    {form && <Dialog title={t('bills.return')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{place ? t('bills.return.stock', { place }) : t('bills.return.noStock')}</p>
      <div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('bills.left')}</th><th className="num">{t('bills.back')}</th></tr></thead><tbody>{lines.filter(l => l.left > 0).map(l => <tr key={l.id}><td><bdi>{l.description}</bdi><div className="muted">{formatMoney(l.unitCost, locale)}{l.measure !== 'PIECE' && ` ${per(t, l.measure)}`}</div>{l.shelf && (form.counts[l.id] ?? 0) > 0 && <Serials name={l.description} need={form.counts[l.id]} shelf={l.shelf} value={form.codes[l.id] ?? []} onChange={codes => set({ codes: { ...form.codes, [l.id]: codes } })} />}</td><td className="num">{qty(t, l.left, l.measure)}</td><td className="num"><QtyInput measure={l.measure} aria-label={`${t('bills.back')}: ${l.description}`} value={form.counts[l.id] ?? 0} empty={0} onValue={n => set({ counts: { ...form.counts, [l.id]: n ?? 0 } })} /></td></tr>)}</tbody></table></div>
      <div className="field"><label htmlFor="return-reason">{t('bills.why')}</label><input id="return-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>
      <div className="grid2"><div className="field"><label htmlFor="return-refund">{t('bills.refund')}</label><MoneyInput id="return-refund" cents={form.refund} empty={0} onCents={refund => set({ refund: refund ?? 0 })} /><small>{t('bills.refund.hint')}</small></div>
        {form.refund > 0 && <div className="field"><label htmlFor="return-method">{t('bills.method')}</label><select id="return-method" value={form.method} onChange={e => set({ method: e.target.value })}>{REFUND_METHODS.map(m => <option key={m} value={m}>{t(`bills.method.${m}`)}</option>)}</select></div>}</div>
      <p>{t('purchases.delivery.total', { goods: formatMoney(goods, locale), vat: formatMoney(vat, locale), total: formatMoney(goods + vat, locale) })}</p>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !goods}>{t('bills.return')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
  </>
}

// An amount off a bill with no goods sent back: a debit note to the supplier.
export function DebitButton({ bill }: { bill: { id: string; number: string; left: number } }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy } = useSend(), [error, setError] = useState(''), [form, setForm] = useState<{ clientRef: string; amount: number | null; reason: string } | null>(null)
  const set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run(`/api/admin/bills/${bill.id}`, 'PATCH', { action: 'debit', ...form }); if (res.ok) { setForm(null); router.push(`/admin/supplier-debit-notes/${res.data.id}`) } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), amount: null, reason: '' }) }}>{t('debits.note')}</button>
    {form && <Dialog title={t('debits.supplier.add', { number: bill.number })} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('debits.supplier.intro')}</p>
      <div className="field"><label htmlFor="debit-amount">{t('debits.amount')}</label><MoneyInput id="debit-amount" required cents={form.amount} onCents={amount => set({ amount })} /><small>{t('debits.most', { amount: formatMoney(bill.left, locale) })}</small></div>
      <div className="field"><label htmlFor="debit-reason">{t('bills.why')}</label><input id="debit-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !form.amount}>{t('debits.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}</>
}
