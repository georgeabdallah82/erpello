'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import type { Split } from '@/lib/landed'
import type { DeliveryChoice } from '@/lib/landed-server'
import { formatMoney } from '@/lib/money'
import { MAX_BILL_LINES, addDays } from '@/lib/payables'
import { DeliveryPicker } from './delivery-picker'

type Supplier = { id: string; name: string; vatBps: number; paymentDays: number }
type Line = { key: number; description: string; quantity: number | null; unitCost: number | null }
// A bill that didn't come with a delivery. The due date and the VAT follow the supplier until someone types their own.
export function BillForm({ suppliers, supplierId: first, today, deliveries, delivery }: { suppliers: Supplier[]; supplierId: string; today: string; deliveries: DeliveryChoice[]; delivery: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy } = useSend(), [clientRef] = useState(() => crypto.randomUUID())
  const [supplierId, setSupplierId] = useState(first), [issuedOn, setIssuedOn] = useState(today), [due, setDue] = useState<string | null>(null), [reference, setReference] = useState(''), [notes, setNotes] = useState(''), [vat, setVat] = useState<number | null | undefined>(undefined)
  const [lines, setLines] = useState<Line[]>([{ key: 0, description: '', quantity: 1, unitCost: null }]), [dirty, setDirty] = useState(false), [error, setError] = useState('')
  const [landed, setLanded] = useState(!!delivery), [picked, setPicked] = useState(delivery ? [delivery] : []), [by, setBy] = useState<Split>('VALUE')
  useLeaveGuard(dirty)
  const supplier = suppliers.find(s => s.id === supplierId), goods = lines.reduce((n, l) => n + (l.quantity ?? 0) * (l.unitCost ?? 0), 0), vatAmount = vat === undefined ? Math.round(goods * (supplier?.vatBps ?? 0) / 10_000) : vat ?? 0, dueOn = due ?? (issuedOn ? addDays(issuedOn, supplier?.paymentDays ?? 0) : '')
  const touch = () => { setDirty(true); setError('') }, set = (l: Line, next: Partial<Line>) => { touch(); setLines(all => all.map(x => x.key === l.key ? { ...x, ...next } : x)) }
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('')
    const res = await run('/api/admin/bills', 'POST', { clientRef, supplierId, issuedOn, dueOn, reference, notes, vatAmount, landed: landed ? { by, receipts: picked } : null, lines: lines.filter(l => l.description.trim() || l.unitCost !== null).map(({ key: _, ...l }) => l) })
    if (res.ok) { setDirty(false); router.push(`/admin/bills/${res.data.id}`) } else setError(res.error ?? '')
  }
  return <form className="stack" onSubmit={save}><section className="card">{!landed && <p className="note">{t('bills.new.goods')} <Link href="/admin/purchase-orders/new">{t('purchases.add')}</Link></p>}
    <div className="grid2"><div className="field"><label htmlFor="bill-supplier">{t('products.vendor')}</label><select id="bill-supplier" required value={supplierId} onChange={e => { touch(); setSupplierId(e.target.value) }}><option value="">{t('purchases.choose')}</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
      <div className="field"><label htmlFor="bill-ref">{t('bills.theirNumber')}</label><input id="bill-ref" dir="auto" maxLength={60} value={reference} onChange={e => { touch(); setReference(e.target.value) }} /></div>
      <div className="field"><label htmlFor="bill-day">{t('bills.issued')}</label><input id="bill-day" type="date" required max={today} value={issuedOn} onChange={e => { touch(); setIssuedOn(e.target.value) }} /></div>
      <div className="field"><label htmlFor="bill-due">{t('bills.due')}</label><input id="bill-due" type="date" required min={issuedOn} value={dueOn} onChange={e => { touch(); setDue(e.target.value) }} /></div></div>
    <div className="table-wrap inputs"><table><thead><tr><th>{t('bills.line')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('bills.price')}</th><th className="num">{t('purchases.total')}</th><th aria-label={t('common.delete')} /></tr></thead><tbody>{lines.map((l, i) => <tr key={l.key}>
      <td><input aria-label={`${t('bills.line')} ${i + 1}`} dir="auto" maxLength={200} placeholder={t(landed ? 'landed.line.hint' : 'bills.line.hint')} value={l.description} onChange={e => set(l, { description: e.target.value })} /></td>
      <td className="num"><NumInput aria-label={`${t('stock.quantity')} ${i + 1}`} value={l.quantity} onValue={quantity => set(l, { quantity })} /></td><td className="num"><MoneyInput aria-label={`${t('bills.price')} ${i + 1}`} cents={l.unitCost} onCents={unitCost => set(l, { unitCost })} /></td>
      <td className="num">{formatMoney((l.quantity ?? 0) * (l.unitCost ?? 0), locale)}</td><td>{lines.length > 1 && <button type="button" className="btn btn-small" aria-label={`${t('common.delete')} ${i + 1}`} onClick={() => { touch(); setLines(all => all.filter(x => x.key !== l.key)) }}>{t('common.delete')}</button>}</td></tr>)}</tbody></table></div>
    {lines.length < MAX_BILL_LINES && <div className="row"><button type="button" className="btn" onClick={() => setLines(all => [...all, { key: Math.max(...all.map(x => x.key)) + 1, description: '', quantity: 1, unitCost: null }])}>{t('bills.addLine')}</button></div>}
    <div className="grid2"><div className="field"><label htmlFor="bill-vat">{t('bills.vat')}</label><MoneyInput id="bill-vat" cents={vatAmount} empty={0} onCents={n => { touch(); setVat(n) }} /><small>{t(landed ? 'landed.vat.hint' : 'bills.vat.hint')}</small></div><div className="field"><label htmlFor="bill-notes">{t('bills.notes')}</label><input id="bill-notes" dir="auto" maxLength={500} value={notes} onChange={e => { touch(); setNotes(e.target.value) }} /></div></div>
    {deliveries.length > 0 && <label className="tick"><input type="checkbox" checked={landed} onChange={e => { touch(); setLanded(e.target.checked) }} /><span>{t('landed.is')}<small>{t('landed.is.hint')}</small></span></label>}
    {landed && <DeliveryPicker deliveries={deliveries} picked={picked} by={by} amount={goods} onPick={ids => { touch(); setPicked(ids) }} onSplit={s => { touch(); setBy(s) }} />}
    <dl className="totals"><div><dt>{t('purchases.vat')}</dt><dd>{formatMoney(vatAmount, locale)}</dd></div><div><dt>{t('purchases.total')}</dt><dd>{formatMoney(goods + vatAmount, locale)}</dd></div></dl>
    {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !goods || (landed && !picked.length)}>{t('bills.save')}</button></div></section></form>
}
