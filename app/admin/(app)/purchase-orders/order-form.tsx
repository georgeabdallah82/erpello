'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Confirm } from '@/components/confirm'
import { ItemPicker } from '@/components/item-picker'
import { MoneyInput, NumInput, QtyInput } from '@/components/num-input'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { shownCompany, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { per, qty, qtyWords, scaleOf, type Measure } from '@/lib/measures'
import { worth, type Pack } from '@/lib/packs'
import { theirPrice, type TheirPrice } from '@/lib/their-prices'
import type { Found } from '@/lib/stock-list'

// `quantity` and `unitCost` are of the pack it is bought in, or of pieces. Kilos are in thousandths, their cost for a whole one.
export type DraftLine = { measure: Measure; productId: string; variantId: string | null; name: string; size: string | null; sku: string; quantity: number | null; unitCost: number | null; packs: Pack[]; pack: Pack | null }
type Draft = { id: string; updatedAt: string; supplierId: string; locationId: string; vatPercent: number | null; expectedOn: string; notes: string; lines: DraftLine[] }
type Supplier = { id: string; name: string; vatBps: number }
// Making an order, and changing it while it is a draft.
export function OrderForm({ order, locations, suppliers, chosen = '' }: { order: Draft | null; locations: { id: string; name: string }[]; suppliers: Supplier[]; chosen?: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [form, setForm] = useState<Draft>(() => order ?? { id: '', updatedAt: '', supplierId: chosen, locationId: locations[0]?.id ?? '', vatPercent: (suppliers.find(s => s.id === chosen)?.vatBps ?? 0) / 100, expectedOn: '', notes: '', lines: [] })
  const [dirty, setDirty] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState<'place' | 'cancel' | null>(null), [seen, setSeen] = useState(order?.updatedAt)
  useLeaveGuard(dirty)
  const set = (next: Partial<Draft>) => { setDirty(true); setError(''); setForm(f => ({ ...f, ...next })) }, same = (a: DraftLine, b: { productId: string; variantId: string | null }) => a.productId === b.productId && a.variantId === b.variantId
  const setLine = (l: { productId: string; variantId: string | null }, change: (x: DraftLine) => Partial<DraftLine>) => { setDirty(true); setError(''); setForm(f => ({ ...f, lines: f.lines.map(x => (same(x, l) ? { ...x, ...change(x) } : x)) })) }
  // What the chosen supplier asks for what is on the order. It never changes a cost by itself.
  const [theirs, setTheirs] = useState<{ of: string; prices: TheirPrice[] }>({ of: '', prices: [] }), products = [...new Set(form.lines.map(l => l.productId))].sort().join(), { supplierId } = form
  useEffect(() => {
    if (!supplierId || !products) return
    const stop = new AbortController(), ids = products.split(',')
    void (async () => {
      try {
        const parts = await Promise.all(Array.from({ length: Math.ceil(ids.length / 100) }, async (_, n) => { const res = await fetch(`/api/admin/suppliers/${supplierId}/prices?products=${ids.slice(n * 100, n * 100 + 100).join()}`, { headers: shownCompany(), signal: stop.signal }); return res.ok ? (await res.json()).prices as TheirPrice[] : [] }))
        setTheirs({ of: supplierId, prices: parts.flat() })
      } catch {}
    })()
    return () => stop.abort()
  }, [supplierId, products])
  const asked = (l: { productId: string; variantId: string | null }, pack: Pack | null) => (theirs.of === supplierId ? theirPrice(theirs.prices, l, pack) : null)
  const add = async (i: Found) => {
    const line = form.lines.find(l => same(l, i)), box = i.pack
    // One more of what the line is bought in. A scanned box adds what is in it to a line of pieces.
    if (line) {
      if (box && line.pack && box.size % line.pack.size) return setError(t('codes.err.otherPack', { name: [line.name, line.size].filter(Boolean).join(', ') }))
      return setLine(i, l => ({ quantity: (l.quantity ?? 0) + (l.pack ? (box ? box.size / l.pack.size : 1) : box?.size ?? scaleOf(l.measure)) }))
    }
    setDirty(true); setError(''); setForm(f => ({ ...f, lines: [...f.lines, { productId: i.productId, variantId: i.variantId, name: i.name, size: i.size, sku: i.sku, measure: i.measure, quantity: box ? 1 : scaleOf(i.measure), unitCost: null, packs: box ? [box] : [], pack: box }] }))
    // The last cost paid, unless a cost was typed meanwhile. Without an answer the box stays empty, to fill in.
    try { const res = await fetch(`/api/admin/purchase-orders?${new URLSearchParams({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}), supplierId })}`, { headers: shownCompany() }); if (res.ok) { const { unitCost, packs, pack, theirs: list } = await res.json(), listed = box && theirPrice(list ?? [], i, box); setForm(f => ({ ...f, lines: f.lines.map(l => (!same(l, i) ? l : l.unitCost !== null ? { ...l, packs } : box ? (l.pack?.size === box.size ? { ...l, packs, unitCost: listed !== null ? listed : pack?.size === box.size ? pack.cost : unitCost === null ? null : worth(box.size, unitCost, l.measure) } : { ...l, packs }) : pack && l.quantity === scaleOf(l.measure) ? { ...l, packs, quantity: 1, pack: { name: pack.name, size: pack.size }, unitCost: pack.cost } : { ...l, packs, unitCost })) })) } } catch {}
  }
  const call = async (action: string, body: object = {}) => { setError(''); const res = await run(order ? `/api/admin/purchase-orders/${order.id}` : '/api/admin/purchase-orders', order ? 'PATCH' : 'POST', { action, seen, ...body }); if (!res.ok) setError(res.error ?? ''); return res }
  const saveNow = () => call('save', { ...form, lines: form.lines.map(({ productId, variantId, measure, quantity, unitCost, pack }) => ({ productId, variantId, measure, quantity, unitCost, pack })) })
  const save = async () => { const res = await saveNow(); if (!res.ok) return; setDirty(false); if (order) router.refresh(); else router.replace(`/admin/purchase-orders/${res.data.id}`) }
  const place = async () => {
    setAsk(null)
    let now = seen
    // Saved first. If it then can't be placed, the page goes on from what was saved.
    if (dirty) { const saved = await saveNow(); if (!saved.ok) return; now = saved.data.updatedAt; setSeen(now); setDirty(false) }
    if ((await call('place', { seen: now })).ok) router.refresh()
  }
  // Another way to buy it: the price goes along, so it stays the same for each piece or kilo. The number stays too: 2 kg are then 2 sacks.
  const buyBy = (l: DraftLine, size: number) => { const pack = l.packs.find(p => p.size === size) ?? null; setLine(l, x => { const one = scaleOf(x.measure); return { pack, quantity: x.quantity === null ? null : Math.max(1, Math.round(x.quantity / (x.pack ? 1 : one))) * (pack ? 1 : one), unitCost: asked(x, pack) ?? (x.unitCost === null ? null : Math.round(x.unitCost * (pack?.size ?? one) / (x.pack?.size ?? one))) } }) }
  const lineTotal = (l: DraftLine) => worth(l.quantity ?? 0, l.unitCost ?? 0, l.pack ? 'PIECE' : l.measure), one = (l: DraftLine) => t(l.measure === 'PIECE' ? 'packs.piece' : `measure.${l.measure}`)
  const anyPack = form.lines.some(l => l.packs.length > 0)
  const goods = form.lines.reduce((n, l) => n + lineTotal(l), 0), vat = Math.round(goods * Math.round((form.vatPercent ?? 0) * 100) / 10_000), noCost = form.lines.filter(l => l.unitCost === null).length, other = form.lines.filter(l => { const p = asked(l, l.pack); return p !== null && p !== l.unitCost })
  return <><section className="card"><div className="grid2">
      <div className="field"><label htmlFor="supplier">{t('products.vendor')}</label><select id="supplier" value={form.supplierId} onChange={e => set({ supplierId: e.target.value, vatPercent: (suppliers.find(s => s.id === e.target.value)?.vatBps ?? 0) / 100 })}><option value="">{t('purchases.choose')}</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>{!suppliers.length && <small>{t('purchases.needSupplier')} <Link href="/admin/suppliers">{t('page.suppliers')}</Link></small>}</div>
      <div className="field"><label htmlFor="to">{t('purchases.deliverTo')}</label><select id="to" value={form.locationId} onChange={e => set({ locationId: e.target.value })}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
      <div className="field"><label htmlFor="expected">{t('purchases.expected')}</label><input id="expected" type="date" value={form.expectedOn} onChange={e => set({ expectedOn: e.target.value })} /></div>
      <div className="field"><label htmlFor="vat">{t('purchases.vatPercent')}</label><NumInput id="vat" decimals value={form.vatPercent} onValue={vatPercent => set({ vatPercent })} /><small>{t('purchases.vat.hint')}</small></div></div>
      <div className="field"><label htmlFor="notes">{t('purchases.notes')}</label><input id="notes" dir="auto" maxLength={500} value={form.notes} onChange={e => set({ notes: e.target.value })} /><small>{t('purchases.notes.hint')}</small></div></section>
    <section className="card"><h2>{t('transfers.items')}</h2><ItemPicker locationId={form.locationId} onPick={i => void add(i)} />
      {form.lines.length ? <><div className="table-wrap inputs"><table><thead><tr><th>{t('products.product')}</th>{anyPack && <th>{t('packs.unit')}</th>}<th className="num">{t('stock.quantity')}</th><th className="num">{t('purchases.unitCost')}</th><th className="num">{t('purchases.total')}</th><th aria-label={t('common.delete')} /></tr></thead><tbody>{form.lines.map(l => { const name = [l.name, l.size].filter(Boolean).join(', '); return <tr key={`${l.productId}:${l.variantId ?? ''}`}>
        <td><bdi>{l.name}</bdi>{l.size && <span className="muted"> · <bdi>{l.size}</bdi></span>}<div className="muted"><span className="ltr">{l.sku}</span></div></td>
        {anyPack && <td>{l.packs.length > 0 ? <select aria-label={`${t('packs.unit')}: ${name}`} value={l.pack?.size ?? 1} onChange={e => buyBy(l, Number(e.target.value))}><option value={1}>{one(l)}</option>{l.packs.map(p => <option key={p.name} value={p.size}>{t('packs.of', { name: p.name, size: qty(t, p.size, l.measure) })}</option>)}</select> : one(l)}</td>}
        <td className="num"><QtyInput measure={l.pack ? 'PIECE' : l.measure} aria-label={`${t('stock.quantity')}: ${name}`} value={l.quantity} onValue={quantity => setLine(l, () => ({ quantity }))} />{l.pack && <div className="muted">{qtyWords(t, (l.quantity ?? 0) * l.pack.size, l.measure)}</div>}</td>
        <td className="num"><MoneyInput aria-label={`${t('purchases.unitCost')}: ${name}`} cents={l.unitCost} onCents={unitCost => setLine(l, () => ({ unitCost }))} />{!l.pack && l.measure !== 'PIECE' && <div className="muted">{per(t, l.measure)}</div>}{other.includes(l) && <div className="muted">{t('asks.theirs', { amount: formatMoney(asked(l, l.pack)!, locale) })}</div>}</td>
        <td className="num">{l.unitCost === null ? '–' : formatMoney(lineTotal(l), locale)}</td>
        <td className="actions"><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${name}`} onClick={() => set({ lines: form.lines.filter(x => !same(x, l)) })}>{t('common.delete')}</button></td></tr> })}</tbody></table></div>
        <dl className="totals"><div><dt>{t('purchases.goods')}</dt><dd>{formatMoney(goods, locale)}</dd></div><div><dt>{t('purchases.vat')}</dt><dd>{formatMoney(vat, locale)}</dd></div><div><dt>{t('purchases.total')}</dt><dd>{formatMoney(goods + vat, locale)}</dd></div></dl></> : <p className="muted">{t('transfers.noItems')}</p>}
      {other.length > 0 && <div className="note row spread"><span>{t('asks.differ', { count: other.length })}</span><button type="button" className="btn btn-small" onClick={() => set({ lines: form.lines.map(l => ({ ...l, unitCost: asked(l, l.pack) ?? l.unitCost })) })}>{t('asks.use')}</button></div>}
      {noCost > 0 && <p className="note">{t('purchases.noCost', { count: noCost })}</p>}</section>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button type="button" className={order ? 'btn' : 'btn btn-main'} disabled={busy || !form.lines.length || (!!order && !dirty)} onClick={save}>{t('transfers.save')}</button>
      {order && <button type="button" className="btn btn-main" disabled={busy || !form.lines.length || !form.supplierId || noCost > 0} onClick={() => setAsk('place')}>{t('purchases.place')}</button>}
      {order && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setAsk('cancel')}>{t('purchases.cancel')}</button>}</div>
    {ask === 'place' && <Confirm main title={t('purchases.place')} body={t('purchases.place.body')} action={t('purchases.place')} busy={busy} onYes={place} onClose={() => setAsk(null)} />}
    {ask === 'cancel' && <Confirm title={t('purchases.cancel')} body={t('purchases.cancel.body')} action={t('purchases.cancel')} busy={busy} onYes={async () => { setAsk(null); if ((await call('cancel')).ok) { setDirty(false); router.refresh() } }} onClose={() => setAsk(null)} />}
    {confirm}</>
}
