'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CustomerPicker } from '@/components/customer-picker'
import { NumInput } from '@/components/num-input'
import { SellerField } from '@/components/seller'
import { useSaleLines, type SaleCompany } from '@/components/sale-lines'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { addDays } from '@/lib/payables'
import type { FoundCustomer } from '@/lib/receivables-server'
import type { Seller } from '@/lib/salespeople-server'
import { MoneyFields, paidCents, type Money } from './money-fields'

// `debit`: a debit note, more to pay with no goods; for an invoice, or for none.
export function InvoiceForm({ start, debit, people, company, locations, today, rate }: { debit?: { id: string; number: string } | true; start: FoundCustomer | null; people: Seller[]; company: SaleCompany; locations: { id: string; name: string }[]; today: string; rate: number | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), money = (n: number) => formatMoney(n, locale)
  const usual = (c: FoundCustomer | null) => (people.some(p => p.id === c?.salespersonId) ? c!.salespersonId! : '')
  const [clientRef] = useState(() => crypto.randomUUID()), [customer, setCustomer] = useState(start), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [over, setOver] = useState(false)
  const [form, setForm] = useState({ issuedOn: today, dueOn: addDays(today, start?.days ?? 0), locationId: locations[0]?.id ?? '', reference: '', notes: '', lbpRate: rate, salespersonId: usual(start) }), [paid, setPaid] = useState<Money>({ method: '', amount: null, lbp: null, rate })
  useLeaveGuard(dirty)
  const touch = () => { setDirty(true); setError(''); setOver(false) }, set = (next: Partial<typeof form>) => { touch(); setForm(f => ({ ...f, ...next })) }
  const lines = useSaleLines({ company, numbers: true, url: '/api/admin/invoices', touched: touch, failed: setError }), total = lines.total
  const choose = (c: FoundCustomer | null) => { touch(); setCustomer(c); if (c) { setForm(f => ({ ...f, dueOn: addDays(f.issuedOn, c.days), salespersonId: usual(c) || f.salespersonId })); void lines.ask(c.id) } }
  const save = async (anyway: boolean) => {
    setError(''); setOver(false)
    const res = await run('/api/admin/invoices', 'POST', { ...form, ...(debit ? { kind: 'DEBIT_NOTE', forInvoiceId: debit === true ? null : debit.id } : {}), clientRef, customerId: customer?.id, total, anyway, paid: paid.method ? { ...paid, amount: paidCents(paid) } : null, lines: lines.body() })
    if (res.ok) { setDirty(false); router.push(`/admin/invoices/${res.data.id}`) } else { setError(res.error ?? ''); setOver(res.code === 'OVER_LIMIT') }
  }
  return <form className="stack" onSubmit={e => { e.preventDefault(); void save(false) }}><section className="card">{debit && debit !== true ? <p><strong><bdi>{customer?.name}</bdi></strong> <span className="muted">{t('credits.for')} <span className="ltr">{debit.number}</span></span></p> : <CustomerPicker chosen={customer} onPick={choose} />}
      {customer && customer.owed > 0 && <p className="note">{t('invoices.owesAlready', { amount: money(customer.owed) })}</p>}
      <div className="grid2"><div className="field"><label htmlFor="issued">{t('invoices.issued')}</label><input id="issued" type="date" required max={today} value={form.issuedOn} onChange={e => set({ issuedOn: e.target.value, ...(e.target.value ? { dueOn: addDays(e.target.value, customer?.days ?? 0) } : {}) })} /></div>
        <div className="field"><label htmlFor="due">{t('bills.due')}</label><input id="due" type="date" required min={form.issuedOn} value={form.dueOn} onChange={e => set({ dueOn: e.target.value })} /></div>
        {lines.goods && <div className="field"><label htmlFor="from">{t('invoices.from')}</label><select id="from" value={form.locationId} onChange={e => set({ locationId: e.target.value })}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><small>{t('invoices.from.hint')}</small></div>}
        <div className="field"><label htmlFor="reference">{t('invoices.reference')}</label><input id="reference" dir="auto" maxLength={60} value={form.reference} onChange={e => set({ reference: e.target.value })} /></div><SellerField id="seller" people={people} value={form.salespersonId} onPick={salespersonId => set({ salespersonId })} /></div>{debit && <div className="field"><label htmlFor="debit-why">{t('bills.why')}</label><input id="debit-why" dir="auto" required minLength={3} maxLength={200} placeholder={t('debits.why.hint')} value={form.notes} onChange={e => set({ notes: e.target.value })} /></div>}</section>
    {lines.editor({ textOnly: !!debit, title: debit ? 'debits.lines' : 'invoices.lines', customerId: customer?.id ?? '', locationId: form.locationId, rate: form.lbpRate })}
    <section className="card"><h2>{t('invoices.payment')}</h2><div className="grid2"><MoneyFields later value={paid} due={total} onChange={next => { touch(); setPaid(p => ({ ...p, ...next })) }} /></div></section>
    <section className="card"><h2>{t('invoices.print')}</h2><div className="grid2"><div className="field"><label htmlFor="lbp-rate">{t('invoices.rate')}</label><NumInput id="lbp-rate" value={form.lbpRate} onValue={lbpRate => set({ lbpRate })} /><small>{t('invoices.rate.hint')}</small></div>{!debit && <div className="field"><label htmlFor="notes">{t('invoices.notes')}</label><input id="notes" dir="auto" maxLength={500} value={form.notes} onChange={e => set({ notes: e.target.value })} /></div>}</div></section>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button className="btn btn-main" disabled={busy || !customer || !lines.ready}>{t(debit ? 'debits.save' : 'invoices.save')}</button>{over && <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>{t('customers.anyway')}</button>}</div><p className="muted">{t(debit ? 'debits.save.hint' : 'invoices.save.hint')}</p>{confirm}</form>
}
