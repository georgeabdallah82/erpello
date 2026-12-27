'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CustomerPicker } from '@/components/customer-picker'
import { ItemPicker } from '@/components/item-picker'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { shownCompany, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { per, qty, scaleOf, type Measure } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import { addDays } from '@/lib/payables'
import { lbpOf, lbpText, lineAmounts } from '@/lib/receivables'
import type { FoundCustomer, LinePrices } from '@/lib/receivables-server'
import type { Found } from '@/lib/stock-list'
import { addLines } from '@/lib/vat'
import { MoneyFields, paidCents, type Money } from './money-fields'

// `quantity` is of the pack it is sold in, or of pieces (kilos in thousandths). `typed`: a price somebody wrote, which choosing another customer leaves alone.
type Line = { key: string; productId: string | null; variantId: string | null; description: string; sku: string; measure: Measure; quantity: number | null; unitPrice: number | null; typed: boolean; discountPercent: number | null; vat: boolean; packs: Pack[]; pack: Pack | null; prices: { size: number | null; price: number }[] }
type Company = { vatBps: number; pricesWithVat: boolean }
export function InvoiceForm({ start, company, locations, today, rate }: { start: FoundCustomer | null; company: Company; locations: { id: string; name: string }[]; today: string; rate: number | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), money = (n: number) => formatMoney(n, locale)
  const [clientRef] = useState(() => crypto.randomUUID()), [customer, setCustomer] = useState(start), [lines, setLines] = useState<Line[]>([]), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [over, setOver] = useState(false)
  const [form, setForm] = useState({ issuedOn: today, dueOn: addDays(today, start?.days ?? 0), locationId: locations[0]?.id ?? '', reference: '', notes: '', lbpRate: rate }), [paid, setPaid] = useState<Money>({ method: '', amount: null, lbp: null, rate })
  useLeaveGuard(dirty)
  const touch = () => { setDirty(true); setError(''); setOver(false) }, set = (next: Partial<typeof form>) => { touch(); setForm(f => ({ ...f, ...next })) }, setLine = (key: string, next: Partial<Line>) => { touch(); setLines(ls => ls.map(l => (l.key === key ? { ...l, ...next } : l))) }
  const priceOf = (l: Pick<Line, 'prices'>, pack: Pack | null) => l.prices.find(p => p.size === (pack?.size ?? null))?.price ?? null
  // Their prices, from the server. Without an answer the box stays as it is, to fill in.
  const ask = async (customerId: string, items: { productId: string | null; variantId: string | null }[]) => {
    const query = new URLSearchParams({ customer: customerId }); for (const i of items) if (i.productId) query.append('item', `${i.productId}:${i.variantId ?? ''}`)
    if (!query.has('item')) return
    try {
      const res = await fetch(`/api/admin/invoices?${query}`, { headers: shownCompany() })
      if (!res.ok) return setError((await res.json()).error || t('error.generic'))
      const { items: found } = await res.json() as { items: LinePrices[] }
      setLines(ls => ls.map(l => { const f = found.find(x => x.productId === l.productId && x.variantId === l.variantId); if (!f) return l; const next = { ...l, packs: f.packs, prices: f.prices }; return { ...next, vat: l.prices.length ? l.vat : f.taxable, unitPrice: l.typed ? l.unitPrice : priceOf(next, l.pack) } }))
    } catch { setError(t('error.network')) }
  }
  const choose = (c: FoundCustomer | null) => { touch(); setCustomer(c); if (c) { setForm(f => ({ ...f, dueOn: addDays(f.issuedOn, c.days) })); void ask(c.id, lines) } }
  const add = (i: Found) => {
    const line = lines.find(l => l.productId === i.productId && l.variantId === i.variantId && l.pack?.size === i.pack?.size)
    if (line) return setLine(line.key, { quantity: (line.quantity ?? 0) + (line.pack ? 1 : scaleOf(line.measure)) })
    touch(); setLines(ls => [...ls, { key: crypto.randomUUID(), productId: i.productId, variantId: i.variantId, description: [i.name, i.size].filter(Boolean).join(', '), sku: i.sku, measure: i.measure, quantity: i.pack ? 1 : scaleOf(i.measure), unitPrice: null, typed: false, discountPercent: null, vat: company.vatBps > 0, packs: i.pack ? [i.pack] : [], pack: i.pack, prices: [] }])
    void ask(customer?.id ?? '', [i])
  }
  const addText = () => { touch(); setLines(ls => [...ls, { key: crypto.randomUUID(), productId: null, variantId: null, description: '', sku: '', measure: 'PIECE', quantity: 1, unitPrice: null, typed: true, discountPercent: null, vat: company.vatBps > 0, packs: [], pack: null, prices: [] }]) }
  // Sold another way: the number stays, so 2 kg are then 2 sacks.
  const sellBy = (l: Line, size: number) => { const pack = l.packs.find(p => p.size === size) ?? null, one = scaleOf(l.measure); setLine(l.key, { pack, typed: false, unitPrice: priceOf(l, pack), quantity: l.quantity === null ? null : Math.max(1, Math.round(l.quantity / (l.pack ? 1 : one))) * (pack ? 1 : one) }) }
  const inStock = (l: Line) => (l.quantity ?? 0) * (l.pack?.size ?? 1), amounts = (l: Line) => lineAmounts({ quantity: inStock(l), unitPrice: l.unitPrice ?? 0, pack: l.pack, measure: l.measure, discountBps: Math.min(10_000, Math.round((l.discountPercent ?? 0) * 100)), vatBps: l.vat ? company.vatBps : 0 }, company.pricesWithVat)
  const sums = addLines(lines.map(amounts), company.pricesWithVat), ready = customer && lines.length > 0 && lines.every(l => l.quantity && l.unitPrice !== null && l.description.trim()), goods = lines.some(l => l.productId), anyPack = lines.some(l => l.packs.length)
  const save = async (anyway: boolean) => {
    setError(''); setOver(false)
    const res = await run('/api/admin/invoices', 'POST', { ...form, clientRef, customerId: customer?.id, total: sums.total, anyway, paid: paid.method ? { ...paid, amount: paidCents(paid) } : null, lines: lines.map(l => ({ productId: l.productId, variantId: l.variantId, measure: l.measure, description: l.description, quantity: inStock(l), unitPrice: l.unitPrice, pack: l.pack, discountPercent: l.discountPercent, vat: l.vat })) })
    if (res.ok) { setDirty(false); router.push(`/admin/invoices/${res.data.id}`) } else { setError(res.error ?? ''); setOver(res.code === 'OVER_LIMIT') }
  }
  return <form className="stack" onSubmit={e => { e.preventDefault(); void save(false) }}><section className="card"><CustomerPicker chosen={customer} onPick={choose} />
      {customer && customer.owed > 0 && <p className="note">{t('invoices.owesAlready', { amount: money(customer.owed) })}</p>}
      <div className="grid2"><div className="field"><label htmlFor="issued">{t('invoices.issued')}</label><input id="issued" type="date" required max={today} value={form.issuedOn} onChange={e => set({ issuedOn: e.target.value, ...(e.target.value ? { dueOn: addDays(e.target.value, customer?.days ?? 0) } : {}) })} /></div>
        <div className="field"><label htmlFor="due">{t('bills.due')}</label><input id="due" type="date" required min={form.issuedOn} value={form.dueOn} onChange={e => set({ dueOn: e.target.value })} /></div>
        {goods && <div className="field"><label htmlFor="from">{t('invoices.from')}</label><select id="from" value={form.locationId} onChange={e => set({ locationId: e.target.value })}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><small>{t('invoices.from.hint')}</small></div>}
        <div className="field"><label htmlFor="reference">{t('invoices.reference')}</label><input id="reference" dir="auto" maxLength={60} value={form.reference} onChange={e => set({ reference: e.target.value })} /></div></div></section>
    <section className="card"><h2>{t('invoices.lines')}</h2><ItemPicker all locationId={form.locationId} onPick={add} />
      {lines.length > 0 ? <><div className="table-wrap inputs tight"><table><thead><tr><th>{t('bills.line')}</th>{anyPack && <th>{t('invoices.soldBy')}</th>}<th className="num">{t('stock.quantity')}</th><th className="num">{t('bills.price')}</th><th className="num">{t('invoices.off')}</th>{company.vatBps > 0 && <th>{t('purchases.vat')}</th>}<th className="num">{t('purchases.total')}</th><th aria-label={t('common.delete')} /></tr></thead><tbody>{lines.map((l, i) => { const name = l.description || String(i + 1); return <tr key={l.key}>
        <td>{l.productId ? <><bdi>{l.description}</bdi><div className="muted"><span className="ltr">{l.sku}</span></div></> : <input dir="auto" required maxLength={200} aria-label={`${t('bills.line')} ${i + 1}`} placeholder={t('invoices.line.hint')} value={l.description} onChange={e => setLine(l.key, { description: e.target.value })} />}</td>
        {anyPack && <td>{l.packs.length > 0 && <select aria-label={`${t('invoices.soldBy')}: ${name}`} value={l.pack?.size ?? 1} onChange={e => sellBy(l, Number(e.target.value))}><option value={1}>{t(l.measure === 'PIECE' ? 'packs.piece' : `measure.${l.measure}`)}</option>{l.packs.map(p => <option key={p.name} value={p.size}>{t('packs.of', { name: p.name, size: qty(t, p.size, l.measure) })}</option>)}</select>}</td>}
        <td className="num"><QtyInput measure={l.pack ? 'PIECE' : l.measure} aria-label={`${t('stock.quantity')}: ${name}`} value={l.quantity} onValue={quantity => setLine(l.key, { quantity })} /></td>
        <td className="num"><MoneyInput aria-label={`${t('bills.price')}: ${name}`} cents={l.unitPrice} onCents={unitPrice => setLine(l.key, { unitPrice, typed: true })} />{!l.pack && l.measure !== 'PIECE' && <div className="muted">{per(t, l.measure)}</div>}</td>
        <td className="num"><NumInput decimals aria-label={`${t('invoices.off')}: ${name}`} value={l.discountPercent} onValue={discountPercent => setLine(l.key, { discountPercent })} /></td>
        {company.vatBps > 0 && <td><input type="checkbox" aria-label={`${t('purchases.vat')}: ${name}`} checked={l.vat} onChange={e => setLine(l.key, { vat: e.target.checked })} /></td>}
        <td className="num">{l.unitPrice === null ? '–' : money(amounts(l).total)}</td>
        <td className="actions"><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${name}`} onClick={() => { touch(); setLines(ls => ls.filter(x => x.key !== l.key)) }}>{t('common.delete')}</button></td></tr> })}</tbody></table></div>
        <dl className="totals">{sums.vat > 0 && <><div><dt>{t('invoices.net')}</dt><dd>{money(sums.net)}</dd></div><div><dt>{t('invoices.vat', { percent: company.vatBps / 100 })}</dt><dd>{money(sums.vat)}</dd></div></>}{form.lbpRate ? <div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(lbpOf(sums.total, form.lbpRate))}</dd></div> : null}<div><dt>{t('purchases.total')}</dt><dd><strong>{money(sums.total)}</strong></dd></div></dl></> : <p className="muted">{t('invoices.noLines')}</p>}
      <div className="row"><button type="button" className="btn" onClick={addText}>{t('invoices.addText')}</button>{company.vatBps > 0 && <span className="muted">{t(company.pricesWithVat ? 'invoices.withVat' : 'invoices.plusVat')}</span>}</div></section>
    <section className="card"><h2>{t('invoices.payment')}</h2><div className="grid2"><MoneyFields later value={paid} due={sums.total} onChange={next => { touch(); setPaid(p => ({ ...p, ...next })) }} /></div></section>
    <section className="card"><h2>{t('invoices.print')}</h2><div className="grid2"><div className="field"><label htmlFor="lbp-rate">{t('invoices.rate')}</label><NumInput id="lbp-rate" value={form.lbpRate} onValue={lbpRate => set({ lbpRate })} /><small>{t('invoices.rate.hint')}</small></div><div className="field"><label htmlFor="notes">{t('invoices.notes')}</label><input id="notes" dir="auto" maxLength={500} value={form.notes} onChange={e => set({ notes: e.target.value })} /></div></div></section>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button className="btn btn-main" disabled={busy || !ready}>{t('invoices.save')}</button>{over && <button type="button" className="btn" disabled={busy} onClick={() => void save(true)}>{t('customers.anyway')}</button>}</div><p className="muted">{t('invoices.save.hint')}</p>{confirm}</form>
}
