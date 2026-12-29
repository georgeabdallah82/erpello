'use client'
import { useState } from 'react'
import { ItemPicker } from '@/components/item-picker'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import type { MessageKey } from '@/lib/i18n'
import { VAT, feeOf, printed, taxLabel, taxesToChoose, type FeeRow, type TaxRow } from '@/lib/lists'
import { per, qty, scaleOf, type Measure } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import { lbpOf, lbpText, lineAmounts } from '@/lib/receivables'
import type { LinePrices } from '@/lib/receivables-server'
import type { Found } from '@/lib/stock-list'
import { taxRows } from '@/lib/tax-rows'
import { addLines, taxParts } from '@/lib/vat'

// The lines of an invoice, a quote or an order, at the customer's prices.
// `quantity` is of the pack it is sold in, or of pieces (kilos in thousandths). `typed`: a price somebody wrote, or that is on the order already, which choosing another customer leaves alone.
export type SaleLine = { key: string; id?: string; productId: string | null; variantId: string | null; description: string; sku: string; measure: Measure; quantity: number | null; unitPrice: number | null; typed: boolean; discountPercent: number | null; tax: string; packs: Pack[]; pack: Pack | null; prices: { size: number | null; price: number }[]; numbered?: boolean; serials?: string[] }
// `taxes`: the company's list, `fees`: what it can add to an invoice or an order.
export type SaleCompany = { pricesWithVat: boolean; taxes: TaxRow[]; fees: FeeRow[] }
// `numbers`: goods with serial numbers say them here, as they leave now. `url`: who answers with a customer's prices. `touched`: something changed. `failed`: the prices could not be read.
export function useSaleLines({ company, url, start = [], numbers, touched, failed }: { numbers?: boolean; company: SaleCompany; url: string; start?: SaleLine[]; touched: () => void; failed: (error: string) => void }) {
  const { t, locale } = useI18n(), [lines, setLines] = useState(start), money = (n: number) => formatMoney(n, locale)
  const setLine = (key: string, next: Partial<SaleLine>) => { touched(); setLines(ls => ls.map(l => (l.key === key ? { ...l, ...next } : l))) }
  const priceOf = (l: Pick<SaleLine, 'prices'>, pack: Pack | null) => l.prices.find(p => p.size === (pack?.size ?? null))?.price ?? null
  // Their prices, from the server. Without an answer the box stays as it is, to fill in.
  const ask = async (customerId: string, items: { productId: string | null; variantId: string | null }[] = lines) => {
    const query = new URLSearchParams({ customer: customerId }); for (const i of items) if (i.productId) query.append('item', `${i.productId}:${i.variantId ?? ''}`)
    if (!query.has('item')) return
    try {
      const res = await fetch(`${url}?${query}`, { headers: shownCompany() })
      if (!res.ok) return failed((await res.json()).error || t('error.generic'))
      const { items: found } = await res.json() as { items: LinePrices[] }
      setLines(ls => ls.map(l => { const f = found.find(x => x.productId === l.productId && x.variantId === l.variantId); if (!f) return l; const next = { ...l, packs: f.packs, prices: f.prices }; return { ...next, tax: l.prices.length ? l.tax : f.tax, unitPrice: l.typed ? l.unitPrice : priceOf(next, l.pack) } }))
    } catch { failed(t('error.network')) }
  }
  const add = (i: Found, customerId: string) => {
    const line = lines.find(l => l.productId === i.productId && l.variantId === i.variantId && l.pack?.size === i.pack?.size)
    if (line && i.serial && numbers) return line.serials?.includes(i.serial) ? undefined : setLine(line.key, { serials: [...line.serials ?? [], i.serial], quantity: Math.max(line.quantity ?? 0, Math.ceil(((line.serials?.length ?? 0) + 1) / (line.pack?.size ?? 1))) })
    if (line) return setLine(line.key, { quantity: (line.quantity ?? 0) + (line.pack ? 1 : scaleOf(line.measure)) })
    touched(); setLines(ls => [...ls, { key: crypto.randomUUID(), productId: i.productId, variantId: i.variantId, description: [i.name, i.size].filter(Boolean).join(', '), sku: i.sku, measure: i.measure, quantity: i.pack ? 1 : scaleOf(i.measure), unitPrice: null, typed: false, discountPercent: null, tax: VAT, packs: i.pack ? [i.pack] : [], pack: i.pack, prices: [], numbered: numbers && i.serials, serials: numbers && i.serial ? [i.serial] : [] }])
    void ask(customerId, [i])
  }
  // A line of words, or one that is filled in: a fee, or the price of a delivery.
  const addText = (own: { description?: string; unitPrice?: number; tax?: string } = {}) => { touched(); setLines(ls => [...ls, { key: crypto.randomUUID(), productId: null, variantId: null, description: '', sku: '', measure: 'PIECE', quantity: 1, unitPrice: null, typed: true, discountPercent: null, tax: VAT, packs: [], pack: null, prices: [], ...own }]) }
  // Takes off the line that was filled in for something no longer chosen, unless it was changed since.
  const dropText = (description: string, unitPrice: number) => setLines(ls => ls.filter(l => l.productId || l.description !== description || l.unitPrice !== unitPrice))
  const rates = new Map(company.taxes.map(x => [x.id, x])), anyTax = company.taxes.some(x => x.bps > 0), bpsOf = (l: SaleLine) => rates.get(l.tax)?.bps ?? 0
  // Sold another way: the number stays, so 2 kg are then 2 sacks.
  const sellBy = (l: SaleLine, size: number) => { const pack = l.packs.find(p => p.size === size) ?? null, one = scaleOf(l.measure); setLine(l.key, { pack, typed: false, unitPrice: priceOf(l, pack), quantity: l.quantity === null ? null : Math.max(1, Math.round(l.quantity / (l.pack ? 1 : one))) * (pack ? 1 : one) }) }
  const inStock = (l: SaleLine) => (l.quantity ?? 0) * (l.pack?.size ?? 1), amounts = (l: SaleLine) => lineAmounts({ quantity: inStock(l), unitPrice: l.unitPrice ?? 0, pack: l.pack, measure: l.measure, discountBps: Math.min(10_000, Math.round((l.discountPercent ?? 0) * 100)), vatBps: bpsOf(l) }, company.pricesWithVat)
  const parts = taxRows({ t, locale }, taxParts(lines.map(l => ({ ...amounts(l), vatBps: bpsOf(l), taxName: rates.has(l.tax) ? printed(rates.get(l.tax)!) : null })), company.pricesWithVat))
  const sums = addLines(lines.map(amounts), company.pricesWithVat), anyPack = lines.some(l => l.packs.length)
  // What is sent to be saved.
  const body = () => lines.map(l => ({ id: l.id, productId: l.productId, variantId: l.variantId, measure: l.measure, description: l.description, quantity: inStock(l), unitPrice: l.unitPrice, pack: l.pack, discountPercent: l.discountPercent, tax: l.tax, serials: l.serials }))
  const editor = ({ title, customerId, locationId, rate, textOnly }: { textOnly?: boolean; title: MessageKey; customerId: string; locationId: string; rate?: number | null }) => <section className="card"><h2>{t(title)}</h2>{!textOnly && <ItemPicker all locationId={locationId} onPick={i => add(i, customerId)} />}
    {lines.length > 0 ? <><div className="table-wrap inputs tight"><table><thead><tr><th>{t('bills.line')}</th>{anyPack && <th>{t('invoices.soldBy')}</th>}<th className="num">{t('stock.quantity')}</th><th className="num">{t('bills.price')}</th><th className="num">{t('invoices.off')}</th>{anyTax && <th>{t('purchases.vat')}</th>}<th className="num">{t('purchases.total')}</th><th aria-label={t('common.delete')} /></tr></thead><tbody>{lines.map((l, i) => { const name = l.description || String(i + 1); return <tr key={l.key}>
      <td>{l.productId ? <><bdi>{l.description}</bdi><div className="muted"><span className="ltr">{l.sku}</span></div>{l.numbered && <Serials name={name} need={inStock(l)} value={l.serials ?? []} onChange={serials => setLine(l.key, { serials })} shelf={{ productId: l.productId, variantId: l.variantId, locationId }} />}</> : <input dir="auto" required maxLength={200} aria-label={`${t('bills.line')} ${i + 1}`} placeholder={t('invoices.line.hint')} value={l.description} onChange={e => setLine(l.key, { description: e.target.value })} />}</td>
      {anyPack && <td>{l.packs.length > 0 && <select aria-label={`${t('invoices.soldBy')}: ${name}`} value={l.pack?.size ?? 1} onChange={e => sellBy(l, Number(e.target.value))}><option value={1}>{t(l.measure === 'PIECE' ? 'packs.piece' : `measure.${l.measure}`)}</option>{l.packs.map(p => <option key={p.name} value={p.size}>{t('packs.of', { name: p.name, size: qty(t, p.size, l.measure) })}</option>)}</select>}</td>}
      <td className="num"><QtyInput measure={l.pack ? 'PIECE' : l.measure} aria-label={`${t('stock.quantity')}: ${name}`} value={l.quantity} onValue={quantity => setLine(l.key, { quantity })} /></td>
      <td className="num"><MoneyInput aria-label={`${t('bills.price')}: ${name}`} cents={l.unitPrice} onCents={unitPrice => setLine(l.key, { unitPrice, typed: true })} />{!l.pack && l.measure !== 'PIECE' && <div className="muted">{per(t, l.measure)}</div>}</td>
      <td className="num"><NumInput decimals aria-label={`${t('invoices.off')}: ${name}`} value={l.discountPercent} onValue={discountPercent => setLine(l.key, { discountPercent })} /></td>
      {anyTax && <td><select aria-label={`${t('purchases.vat')}: ${name}`} value={l.tax} onChange={e => setLine(l.key, { tax: e.target.value })}>{taxesToChoose(company.taxes, l.tax).map(x => <option key={x.id} value={x.id}>{taxLabel(t, x)}</option>)}</select></td>}
      <td className="num">{l.unitPrice === null ? '–' : money(amounts(l).total)}</td>
      <td className="actions"><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${name}`} onClick={() => { touched(); setLines(ls => ls.filter(x => x.key !== l.key)) }}>{t('common.delete')}</button></td></tr> })}</tbody></table></div>
      <dl className="totals">{sums.vat > 0 && <><div><dt>{t('invoices.net')}</dt><dd>{money(sums.net)}</dd></div>{parts.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>)}</>}{rate ? <div><dt>{t('invoices.inPounds')}</dt><dd className="ltr">{lbpText(lbpOf(sums.total, rate))}</dd></div> : null}<div><dt>{t('purchases.total')}</dt><dd><strong>{money(sums.total)}</strong></dd></div></dl></> : <p className="muted">{t(textOnly ? 'debits.noLines' : 'invoices.noLines')}</p>}
    <div className="row"><button type="button" className="btn" onClick={() => addText()}>{t('invoices.addText')}</button>{company.fees.length > 0 && !textOnly && <select aria-label={t('fees.add')} value="" onChange={e => { const f = company.fees.find(x => x.id === e.target.value); if (f) addText({ description: f.name, unitPrice: feeOf(f, lines.reduce((n, l) => n + amounts(l).total, 0)), tax: f.taxId ?? VAT }) }}><option value="">{t('fees.add')}</option>{company.fees.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}{anyTax && <span className="muted">{t(company.pricesWithVat ? 'invoices.withVat' : 'invoices.plusVat')}</span>}</div></section>
  return { ask, body, addText, dropText, editor, total: sums.total, goods: lines.some(l => l.productId), ready: lines.length > 0 && lines.every(l => l.quantity && l.unitPrice !== null && l.description.trim()) }
}
