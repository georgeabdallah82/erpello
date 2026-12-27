'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { NumInput, QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { nextShare, packText } from '@/lib/packs'
import type { OrderKind } from '@/lib/orders'
import { MoneyFields, paidCents, type Money } from '../invoices/money-fields'

const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
export type DriverChoice = { id: string; name: string }
export function DriverSelect({ value, drivers, onChange }: { value: string; drivers: DriverChoice[]; onChange: (id: string) => void }) {
  const { t } = useI18n()
  return <div className="field"><label htmlFor="driver">{t('deliveries.driver')}</label><select id="driver" value={value} onChange={e => onChange(e.target.value)}><option value="">{t('deliveries.noDriver')}</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
}
// Confirm a draft, set goods aside again, or a customer's yes to a quote: one press.
export function OrderButton({ id, action, overLimit = false, main = false }: { id: string; action: 'confirm' | 'hold' | 'accept'; overLimit?: boolean; main?: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState<{ text: string; over: boolean } | null>(null)
  const go = async (anyway: boolean) => { setError(null); const res = await run(`/api/admin/orders/${id}`, 'PATCH', { action, anyway }); if (!res.ok) return setError({ text: res.error ?? '', over: res.code === 'OVER_LIMIT' }); if (action === 'accept') router.push(`/admin/orders/${res.data.id}`); router.refresh() }
  return <><button type="button" className={main ? 'btn btn-main' : 'btn'} disabled={busy} onClick={() => void go(false)}>{t(action === 'confirm' ? 'orders.confirm' : action === 'hold' ? 'orders.hold' : 'quotes.accept')}</button>
    {error && <Dialog title={t(action === 'confirm' ? 'orders.confirm' : action === 'hold' ? 'orders.hold' : 'quotes.accept')} onClose={() => setError(null)}><Problem text={error.text} /><div className="row">{error.over && overLimit && <button type="button" className="btn btn-main" disabled={busy} onClick={() => void go(true)}>{t('customers.anyway')}</button>}<button type="button" className="btn" onClick={() => setError(null)}>{t('common.close')}</button></div></Dialog>}{confirm}</>
}
// `rest`: some of it was delivered. `decline`: the customer said no to a quote; the reason may stay empty.
export function EndButton({ id, kind, rest = false, decline = false }: { id: string; kind: OrderKind; rest?: boolean; decline?: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [reason, setReason] = useState<string | null>(null), [error, setError] = useState(''), name = t(decline ? 'quotes.decline' : kind === 'QUOTE' ? 'orders.end.quote' : rest ? 'orders.end.rest' : 'orders.end')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/orders/${id}`, 'PATCH', { action: decline ? 'decline' : 'end', kind, reason }); if (res.ok) { setReason(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={decline ? 'btn' : 'btn btn-danger'} onClick={() => { setError(''); setReason('') }}>{name}</button>
    {reason !== null && <Dialog title={name} onClose={() => setReason(null)}><form className="stack" onSubmit={save}><p>{t(decline ? 'quotes.decline.body' : kind === 'QUOTE' ? 'orders.end.quote.body' : rest ? 'orders.end.rest.body' : 'orders.end.body')}</p><div className="field"><label htmlFor="end-reason">{t(decline ? 'quotes.decline.why' : 'bills.reason')}</label><input id="end-reason" dir="auto" required={!decline} minLength={decline ? undefined : 3} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
      <Problem text={error} /><div className="row"><button className={decline ? 'btn btn-main' : 'btn btn-danger'} disabled={busy}>{name}</button><button type="button" className="btn" onClick={() => setReason(null)}>{t('common.close')}</button></div></form></Dialog>}{confirm}</>
}

export type SendLine = { id: string; description: string; measure: string; packName: string | null; packSize: number | null; quantity: number; delivered: number; left: number; held: number; total: number; vatAmount: number; shelf: { productId: string; variantId: string | null; locationId: string } | null }
type SendForm = Money & { clientRef: string; now: boolean; counts: Record<string, number | null>; codes: Record<string, string[]>; leftOn: string; driverId: string; address: string; note: string }
// Goods of an order leave: handed over now, or on their way. `takesMoney`: may record a payment and go over a limit.
export function SendButton({ orderId, lines, vatIncluded, address, drivers, today, rate, takesMoney }: { orderId: string; lines: SendLine[]; vatIncluded: boolean; address: string; drivers: DriverChoice[]; today: string; rate: number | null; takesMoney: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<SendForm | null>(null), [error, setError] = useState(''), [over, setOver] = useState(false)
  const open = () => { setError(''); setOver(false); setForm({ clientRef: crypto.randomUUID(), now: true, codes: {}, counts: Object.fromEntries(lines.map(l => [l.id, Math.floor(l.held / (l.packSize ?? 1))])), leftOn: today, driverId: '', address, note: '', method: '', amount: null, lbp: null, rate }) }
  const set = (next: Partial<SendForm>) => { setError(''); setOver(false); setForm(f => f && { ...f, ...next }) }, count = (l: SendLine) => (form?.counts[l.id] ?? 0) * (l.packSize ?? 1), part = (l: SendLine, whole: number) => nextShare(whole, l.delivered, Math.min(count(l), l.left), l.quantity)
  const total = lines.reduce((n, l) => n + part(l, l.total) + (vatIncluded ? 0 : part(l, l.vatAmount)), 0)
  const save = async (anyway: boolean) => { const f = form!, res = await run('/api/admin/deliveries', 'POST', { orderId, clientRef: f.clientRef, now: f.now, lines: lines.map(l => ({ id: l.id, quantity: count(l), serials: f.codes[l.id] })), leftOn: f.leftOn, driverId: f.driverId, address: f.address, note: f.note, anyway, paid: f.now && f.method ? { ...f, amount: paidCents(f) } : null }); if (res.ok) { setForm(null); router.refresh() } else { setError(res.error ?? ''); setOver(res.code === 'OVER_LIMIT') } }
  return <><button type="button" className="btn btn-main" onClick={open}>{t('deliveries.add')}</button>
    {form && <Dialog title={t('deliveries.title')} onClose={() => setForm(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void save(false) }}>
      <div className="field"><label htmlFor="how">{t('deliveries.how')}</label><select id="how" value={form.now ? 'now' : 'out'} onChange={e => set({ now: e.target.value === 'now', leftOn: today })}><option value="now">{t('deliveries.how.now')}</option><option value="out">{t('deliveries.how.out')}</option></select></div>
      <div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('deliveries.toGo')}</th><th className="num">{t('deliveries.count')}</th></tr></thead><tbody>{lines.filter(l => l.left > 0).map(l => { const label = `${t('deliveries.count')}: ${l.description}`, put = (n: number | null) => set({ counts: { ...form.counts, [l.id]: n } }); return <tr key={l.id}><td><bdi>{l.description}</bdi>{l.packName && <div className="muted"><bdi>{l.packName}</bdi></div>}{l.shelf && count(l) > 0 && <Serials name={l.description} need={count(l)} shelf={l.shelf} value={form.codes[l.id] ?? []} onChange={codes => set({ codes: { ...form.codes, [l.id]: codes } })} />}</td>
        <td className="num"><bdi>{l.packSize ? packText(l.left, l, t) : qty(t, l.left, l.measure)}</bdi>{l.held < l.left && <div><span className="pill pill-bad">{t('orders.short')}</span></div>}</td><td className="num">{l.packSize ? <NumInput aria-label={label} value={form.counts[l.id]} onValue={put} /> : <QtyInput measure={l.measure} aria-label={label} value={form.counts[l.id]} onValue={put} />}</td></tr> })}</tbody></table></div>
      <div className="grid2"><div className="field"><label htmlFor="left-on">{t(form.now ? 'common.date' : 'deliveries.day')}</label><input id="left-on" type="date" required max={form.now ? today : undefined} value={form.leftOn} onChange={e => set({ leftOn: e.target.value })} /></div>
        {drivers.length > 0 && <DriverSelect value={form.driverId} drivers={drivers} onChange={driverId => set({ driverId })} />}
        <div className="field"><label htmlFor="send-to">{t('orders.address')}</label><input id="send-to" dir="auto" maxLength={300} value={form.address} onChange={e => set({ address: e.target.value })} /></div><div className="field"><label htmlFor="send-note">{t('deliveries.note')}</label><input id="send-note" dir="auto" maxLength={300} value={form.note} onChange={e => set({ note: e.target.value })} /></div>
        {form.now && takesMoney && <MoneyFields later value={form} due={total} onChange={set} />}</div>
      <p><strong>{t('deliveries.worth', { amount: formatMoney(total, locale) })}</strong></p>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy || !lines.some(l => count(l) > 0)}>{t(form.now ? 'deliveries.save.now' : 'deliveries.save.out')}</button>{over && takesMoney && <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>{t('customers.anyway')}</button>}<button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}

// A delivery on its way: it arrived, it came back, or someone else takes it.
export function ArrivedButton({ id, number, total, leftOn, today, rate, takesMoney, small = false }: { id: string; number: string; total: number; leftOn: string; today: string; rate: number | null; takesMoney: boolean; small?: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<(Money & { on: string }) | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const f = form!, res = await run(`/api/admin/deliveries/${id}`, 'PATCH', { action: 'arrived', on: f.on, paid: f.method ? { ...f, amount: paidCents(f) } : null }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={small ? 'btn btn-small' : 'btn btn-main'} aria-label={small ? `${t('deliveries.arrived')}: ${number}` : undefined} onClick={() => { setError(''); setForm({ on: today, method: '', amount: null, lbp: null, rate }) }}>{t('deliveries.arrived')}</button>
    {form && <Dialog title={`${t('deliveries.arrived')}: ${number}`} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><p>{t('deliveries.arrived.body')} <strong>{t('deliveries.worth', { amount: formatMoney(total, locale) })}</strong></p>
      <div className="grid2"><div className="field"><label htmlFor="arrived-on">{t('deliveries.arrived.on')}</label><input id="arrived-on" type="date" required min={leftOn} max={today} value={form.on} onChange={e => setForm({ ...form, on: e.target.value })} /></div>{takesMoney && <MoneyFields later value={form} due={total} onChange={next => { setError(''); setForm(f => f && { ...f, ...next }) }} />}</div>
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{t('deliveries.arrived.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
export function BackButton({ id }: { id: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [reason, setReason] = useState<string | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/deliveries/${id}`, 'PATCH', { action: 'back', reason }); if (res.ok) { setReason(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setReason('') }}>{t('deliveries.back')}</button>{reason !== null && <Dialog title={t('deliveries.back')} onClose={() => setReason(null)}><form className="stack" onSubmit={save}><p>{t('deliveries.back.body')}</p><div className="field"><label htmlFor="back-reason">{t('deliveries.back.why')}</label><input id="back-reason" dir="auto" required minLength={3} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></div>
    <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setReason(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
export function DriverButton({ id, driverId, drivers }: { id: string; driverId: string; drivers: DriverChoice[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [chosen, setChosen] = useState<string | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/deliveries/${id}`, 'PATCH', { action: 'driver', driverId: chosen }); if (res.ok) { setChosen(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => { setError(''); setChosen(driverId) }}>{t('deliveries.changeDriver')}</button>{chosen !== null && <Dialog title={t('deliveries.changeDriver')} onClose={() => setChosen(null)}><form className="stack" onSubmit={save}><DriverSelect value={chosen} drivers={drivers} onChange={setChosen} />
    <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setChosen(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
