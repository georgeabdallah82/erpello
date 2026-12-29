'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CustomerPicker } from '@/components/customer-picker'
import { SellerField } from '@/components/seller'
import { useSaleLines, type SaleCompany, type SaleLine } from '@/components/sale-lines'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useSend } from '@/components/use-send'
import type { DeliveryTypeRow } from '@/lib/lists'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import type { OrderKind } from '@/lib/orders'
import type { FoundCustomer } from '@/lib/receivables-server'
import type { Seller } from '@/lib/salespeople-server'

export type OrderStart = { id: string; version: number; open: boolean; orderedOn: string; wantedOn: string; locationId: string; reference: string; notes: string; address: string; salespersonId: string; deliveryTypeId: string; lines: SaleLine[]; customerFixed: boolean }
const URL = '/api/admin/orders'
// A quote or an order, new or changed. `overLimit`: may let a customer owe more than their limit.
export function OrderForm({ kind, people, customer: first, was, company, locations, today, until, overLimit, ways }: { ways: DeliveryTypeRow[]; kind: OrderKind; people: Seller[]; customer: FoundCustomer | null; was?: OrderStart; company: SaleCompany; locations: { id: string; name: string }[]; today: string; until: string; overLimit: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), quote = kind === 'QUOTE', [clientRef] = useState(() => crypto.randomUUID())
  const usual = (c: FoundCustomer | null) => (people.some(p => p.id === c?.salespersonId) ? c!.salespersonId! : '')
  const [customer, setCustomer] = useState(first), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [over, setOver] = useState(false)
  const [form, setForm] = useState({ orderedOn: was?.orderedOn ?? today, wantedOn: was?.wantedOn ?? (quote ? until : ''), locationId: was?.locationId || (locations[0]?.id ?? ''), reference: was?.reference ?? '', notes: was?.notes ?? '', address: was?.address ?? first?.address ?? '', salespersonId: was?.salespersonId ?? usual(first), deliveryTypeId: was?.deliveryTypeId ?? '' })
  const touch = () => { setDirty(true); setError(''); setOver(false) }, set = (next: Partial<typeof form>) => { touch(); setForm(f => ({ ...f, ...next })) }
  const lines = useSaleLines({ company, url: URL, start: was?.lines, touched: touch, failed: setError })
  useLeaveGuard(dirty)
  const choose = (c: FoundCustomer | null) => { touch(); setCustomer(c); if (c) { setForm(f => ({ ...f, address: c.address ?? '', salespersonId: usual(c) || f.salespersonId })); void lines.ask(c.id) } }
  // Its price is a line of the order, in place of the line of the one chosen before.
  const deliver = (id: string) => { const old = ways.find(w => w.id === form.deliveryTypeId), now = ways.find(w => w.id === id); set({ deliveryTypeId: id }); if (old?.price) lines.dropText(old.name, old.price); if (now?.price) lines.addText({ description: now.name, unitPrice: now.price }) }
  const save = async (confirmed: boolean, anyway: boolean) => {
    setError(''); setOver(false)
    const res = await run(was ? `${URL}/${was.id}` : URL, was ? 'PUT' : 'POST', { ...form, kind, clientRef, version: was?.version, customerId: customer?.id, total: lines.total, confirm: confirmed, anyway, lines: lines.body() })
    if (res.ok) { setDirty(false); router.push(`/admin/${quote ? 'quotes' : 'orders'}/${res.data.id}`); router.refresh() } else { setError(res.error ?? ''); setOver(res.code === 'OVER_LIMIT') }
  }
  const off = busy || !customer || !lines.ready
  return <form className="stack" onSubmit={e => { e.preventDefault(); void save(!quote, false) }}>
    <section className="card">{was?.customerFixed ? <div className="stack"><h2>{t('invoices.customer')}</h2><strong><bdi>{customer?.name}</bdi></strong></div> : <CustomerPicker url={URL} chosen={customer} onPick={choose} />}
      {!quote && customer && customer.owed > 0 && <p className="note">{t('invoices.owesAlready', { amount: formatMoney(customer.owed, locale) })}</p>}
      <div className="grid2"><div className="field"><label htmlFor="ordered">{t(quote ? 'quotes.date' : 'orders.date')}</label><input id="ordered" type="date" required max={today} value={form.orderedOn} onChange={e => set({ orderedOn: e.target.value })} /></div>
        <div className="field"><label htmlFor="wanted">{t(quote ? 'quotes.until' : 'orders.wanted')}</label><input id="wanted" type="date" required={quote} min={form.orderedOn} value={form.wantedOn} onChange={e => set({ wantedOn: e.target.value })} /></div>
        {!quote && lines.goods && <div className="field"><label htmlFor="from">{t('invoices.from')}</label><select id="from" value={form.locationId} onChange={e => set({ locationId: e.target.value })}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><small>{t('orders.from.hint')}</small></div>}
        <div className="field"><label htmlFor="reference">{t('invoices.reference')}</label><input id="reference" dir="auto" maxLength={60} value={form.reference} onChange={e => set({ reference: e.target.value })} /></div>
        {ways.length > 0 && <div className="field"><label htmlFor="way">{t('deliveryTypes.one')}</label><select id="way" value={form.deliveryTypeId} onChange={e => deliver(e.target.value)}><option value="">{t('common.choose')}</option>{ways.map(w => <option key={w.id} value={w.id}>{w.price ? `${w.name} (${formatMoney(w.price, locale)})` : w.name}</option>)}</select></div>}
        <div className="field"><label htmlFor="address">{t('orders.address')}</label><input id="address" dir="auto" maxLength={300} value={form.address} onChange={e => set({ address: e.target.value })} /><small>{t('orders.address.hint')}</small></div>
        <div className="field"><label htmlFor="notes">{t('invoices.notes')}</label><input id="notes" dir="auto" maxLength={500} value={form.notes} onChange={e => set({ notes: e.target.value })} /></div><SellerField id="seller" people={people} value={form.salespersonId} onPick={salespersonId => set({ salespersonId })} /></div></section>
    {lines.editor({ title: quote ? 'quotes.lines' : 'orders.lines', customerId: customer?.id ?? '', locationId: form.locationId })}
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button className="btn btn-main" disabled={off}>{t(quote ? 'quotes.save' : was?.open ? 'orders.save' : 'orders.confirm')}</button>
      {!quote && !was?.open && <button type="button" className="btn" disabled={off} onClick={() => void save(false, false)}>{t('orders.saveDraft')}</button>}
      {over && overLimit && <button type="button" className="btn" disabled={busy} onClick={() => void save(true, true)}>{t('customers.anyway')}</button>}</div>
    <p className="muted">{t(quote ? 'quotes.save.hint' : was?.open ? 'orders.edit.intro' : 'orders.confirm.hint')}</p>{confirm}</form>
}
