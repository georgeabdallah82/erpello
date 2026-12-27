'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { nextShare } from '@/lib/packs'
import { GIVE_BACK_METHODS } from '@/lib/receivables'
import { MoneyFields, paidCents, type Money } from './money-fields'

const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
type Who = { id: string; name: string }
// Money from a customer: for one invoice, or for whatever is oldest.
export function ReceiveButton({ customer, owed, invoice, today, rate, label }: { customer: Who; owed: number; invoice?: { id: string; number: string; left: number }; today: string; rate: number | null; label?: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), due = invoice ? invoice.left : owed
  const [form, setForm] = useState<(Money & { clientRef: string; paidOn: string; reference: string; ahead: boolean }) | null>(null), [error, setError] = useState('')
  const open = () => { setError(''); setForm({ clientRef: crypto.randomUUID(), method: 'CASH', amount: due || null, lbp: null, rate, paidOn: today, reference: '', ahead: false }) }
  const set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }, cents = form && paidCents(form)
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run('/api/admin/customer-payments', 'POST', { ...form, customerId: customer.id, invoiceId: invoice?.id }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={label ? 'btn btn-small' : 'btn btn-main'} aria-label={label} onClick={open}>{t(label ? 'receive.short' : 'receive.add')}</button>
    {form && <Dialog title={t('receive.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}>
      <p>{invoice ? t('receive.invoice', { name: customer.name, number: invoice.number, amount: formatMoney(invoice.left, locale) }) : owed ? t('receive.owed', { name: customer.name, amount: formatMoney(owed, locale) }) : t('receive.nothing', { name: customer.name })}</p>
      <div className="grid2"><MoneyFields value={form} due={due} onChange={set} />
        <div className="field"><label htmlFor="pay-day">{t('bills.paidOn')}</label><input id="pay-day" type="date" required max={today} value={form.paidOn} onChange={e => set({ paidOn: e.target.value })} /></div>
        <div className="field"><label htmlFor="pay-ref">{t('receive.reference')}</label><input id="pay-ref" dir="auto" maxLength={60} value={form.reference} onChange={e => set({ reference: e.target.value })} /></div></div>
      {(cents ?? 0) > owed && <label className="tick"><input type="checkbox" checked={form.ahead} onChange={e => set({ ahead: e.target.checked })} /><span>{t('receive.ahead')}<small>{t('receive.ahead.hint')}</small></span></label>}
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !cents}>{t('bills.pay.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}
  </>
}

type Line = { id: string; description: string; quantity: number; total: number; vatAmount: number; left: number; measure: string; stock: boolean; out: string[] }
// Part of an invoice taken back: some of its goods, or an amount off. `spare`: what the customer has ahead, less what they owe.
export function CreditButton({ invoice, lines, place }: { invoice: { id: string; left: number; vatIncluded: boolean; spare: number }; lines: Line[]; place: string | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy } = useSend(), [error, setError] = useState('')
  const [form, setForm] = useState<{ clientRef: string; by: 'goods' | 'amount'; counts: Record<string, number>; codes: Record<string, string[]>; amount: number | null; goods: boolean; reason: string; payout: number; method: string } | null>(null)
  const set = (next: object) => { setError(''); setForm(f => f && { ...f, ...next }) }, money = (n: number) => formatMoney(n, locale)
  const part = (l: Line, whole: number) => nextShare(whole, l.quantity - l.left, Math.min(form!.counts[l.id] ?? 0, l.left), l.quantity)
  const total = !form ? 0 : form.by === 'amount' ? form.amount ?? 0 : lines.reduce((n, l) => n + part(l, l.total) + (invoice.vatIncluded ? 0 : part(l, l.vatAmount)), 0), most = Math.max(0, total + invoice.spare)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); const f = form!
    const res = await run(`/api/admin/invoices/${invoice.id}`, 'PATCH', { action: 'credit', clientRef: f.clientRef, reason: f.reason, ...(f.by === 'amount' ? { amount: f.amount } : { lines: lines.map(l => ({ id: l.id, quantity: f.counts[l.id] ?? 0, serials: f.codes[l.id] })), goods: f.goods }), payout: f.payout, method: f.method })
    if (res.ok) { setForm(null); router.push(`/admin/credit-notes/${res.data.id}`) } else setError(res.error ?? '')
  }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), by: 'goods', counts: {}, codes: {}, amount: null, goods: true, reason: '', payout: 0, method: 'CASH' }) }}>{t('credits.add')}</button>
    {form && <Dialog title={t('credits.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('credits.intro', { left: money(invoice.left) })}</p>
      <div className="field"><label htmlFor="credit-by">{t('credits.by')}</label><select id="credit-by" value={form.by} onChange={e => set({ by: e.target.value })}><option value="goods">{t('credits.by.goods')}</option><option value="amount">{t('credits.by.amount')}</option></select></div>
      {form.by === 'goods' ? <><div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('bills.left')}</th><th className="num">{t('bills.back')}</th></tr></thead><tbody>{lines.filter(l => l.left > 0).map(l => <tr key={l.id}><td><bdi>{l.description}</bdi>{form.goods && (form.counts[l.id] ?? 0) > 0 && l.out.length > (form.counts[l.id] ?? 0) && <Serials name={l.description} among={l.out} need={form.counts[l.id]} value={form.codes[l.id] ?? []} onChange={codes => set({ codes: { ...form.codes, [l.id]: codes } })} />}</td><td className="num">{qty(t, l.left, l.measure)}</td><td className="num"><QtyInput measure={l.measure} aria-label={`${t('bills.back')}: ${l.description}`} value={form.counts[l.id] ?? 0} empty={0} onValue={n => set({ counts: { ...form.counts, [l.id]: n ?? 0 } })} /></td></tr>)}</tbody></table></div>
          {place && <label className="tick"><input type="checkbox" checked={form.goods} onChange={e => set({ goods: e.target.checked })} /><span>{t('credits.goods', { place })}<small>{t('credits.goods.hint')}</small></span></label>}</>
        : <div className="field"><label htmlFor="credit-amount">{t('credits.amount')}</label><MoneyInput id="credit-amount" required cents={form.amount} onCents={amount => set({ amount })} /></div>}
      <div className="field"><label htmlFor="credit-reason">{t('bills.why')}</label><input id="credit-reason" dir="auto" required minLength={3} maxLength={200} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>
      {most > 0 && <div className="grid2"><div className="field"><label htmlFor="credit-payout">{t('credits.payout')}</label><MoneyInput id="credit-payout" cents={form.payout} empty={0} onCents={payout => set({ payout: payout ?? 0 })} /><small>{t('credits.payout.hint', { most: money(most) })}</small></div>
        {form.payout > 0 && <div className="field"><label htmlFor="credit-method">{t('bills.method')}</label><select id="credit-method" value={form.method} onChange={e => set({ method: e.target.value })}>{GIVE_BACK_METHODS.map(m => <option key={m} value={m}>{t(`bills.method.${m}`)}</option>)}</select></div>}</div>}
      <p><strong>{t('credits.total', { total: money(total) })}</strong></p>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !total}>{t('credits.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
  </>
}

export function WriteOffButton({ customer, owed }: { customer: Who; owed: number }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<{ clientRef: string; amount: number | null; reason: string } | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/receivables/${customer.id}`, 'PATCH', { action: 'writeOff', ...form }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-danger" onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), amount: owed, reason: '' }) }}>{t('writeOff.add')}</button>
    {form && <Dialog title={t('writeOff.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('writeOff.body', { name: customer.name })}</p>
      <div className="field"><label htmlFor="off-amount">{t('bills.amount')}</label><MoneyInput id="off-amount" required cents={form.amount} onCents={amount => setForm({ ...form, amount })} /></div><div className="field"><label htmlFor="off-reason">{t('bills.why')}</label><input id="off-reason" dir="auto" required minLength={3} maxLength={200} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>
      <Problem text={error} /><div className="row"><button className="btn btn-danger" disabled={busy || !form.amount}>{t('writeOff.add')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}

export function TermsButton({ customer, days, limit }: { customer: Who; days: number; limit: number }) {
  const { t } = useI18n(), router = useRouter(), { run, busy } = useSend(), [form, setForm] = useState<{ days: number | null; limit: number | null } | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/receivables/${customer.id}`, 'PATCH', { action: 'terms', days: form!.days ?? 0, limit: form!.limit }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setForm({ days, limit: limit || null }) }}>{t('terms.change')}</button>
    {form && <Dialog title={t('terms.change')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}>
      <div className="field"><label htmlFor="terms-days">{t('terms.days')}</label><NumInput id="terms-days" value={form.days} onValue={days => setForm({ ...form, days })} /><small>{t('terms.days.hint')}</small></div><div className="field"><label htmlFor="terms-limit">{t('terms.limit')}</label><MoneyInput id="terms-limit" cents={form.limit} onCents={limit => setForm({ ...form, limit })} /><small>{t('terms.limit.hint')}</small></div>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}</>
}
