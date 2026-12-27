'use client'
import { Filters } from '@/components/filters'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { ItemPicker } from '@/components/item-picker'
import { MoneyInput } from '@/components/num-input'
import { SheetCard } from '@/components/sheet-card'
import { shownCompany, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { listPrice } from '@/lib/list-price'
import { per, qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import type { Found } from '@/lib/stock-list'
import { priceForOne } from '@/lib/their-prices'

type Row = { id: string; productId: string; variantId: string | null; name: string; size: string | null; sku: string; sizes: boolean; measure: string; packName: string | null; packSize: number | null; price: number; own: number; cost: number | null; current: boolean }
type Editing = { productId: string; variantId: string | null; name: string; size: string | null; measure: string; own: number; packs: Pack[]; fixed: boolean; pack: string; price: number | null; every: boolean }
export function ListItems({ listId, rows, canEdit, searched }: { listId: string; rows: Row[]; canEdit: boolean; searched: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), url = `/api/admin/price-lists/${listId}/prices`
  const [adding, setAdding] = useState(false), [editing, setEditing] = useState<Editing | null>(null), [removing, setRemoving] = useState<Row | null>(null), [error, setError] = useState('')
  const money = (n: number) => formatMoney(n, locale), nameOf = (r: { name: string; size: string | null }) => [r.name, r.size].filter(Boolean).join(', '), one = (measure: string) => t(measure === 'PIECE' ? 'packs.piece' : `measure.${measure as 'KG'}`), normal = (r: { own: number; measure: string }, pack: Pack | null) => listPrice(null, { productId: '', variantId: null, own: r.own, measure: r.measure }, pack).price, packOf = (r: Row) => (r.packName ? { name: r.packName, size: r.packSize! } : null)
  const close = () => { setAdding(false); setEditing(null); setRemoving(null) }
  const pick = async (i: Found) => {
    setError('')
    try {
      const res = await fetch(`${url}?${new URLSearchParams({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}) })}`, { headers: shownCompany() }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      setEditing({ productId: i.productId, variantId: i.variantId, name: data.name, size: data.size, measure: data.measure, own: data.own, packs: data.packs, fixed: false, pack: i.pack?.name ?? '', price: null, every: false })
    } catch { setError(t('error.network')) }
  }
  const change = (r: Row) => { setError(''); const pack = packOf(r); setEditing({ productId: r.productId, variantId: r.variantId, name: r.name, size: r.size, measure: r.measure, own: r.own, packs: pack ? [pack] : [], fixed: true, pack: r.packName ?? '', price: r.price, every: false }) }
  const save = async () => { const e = editing!; setError(''); const res = await run(url, 'POST', { productId: e.productId, variantId: e.every ? null : e.variantId, pack: e.pack, price: e.price }); if (!res.ok) return setError(res.error ?? ''); close(); router.refresh() }
  const remove = async () => { setError(''); const res = await run(url, 'DELETE', { id: removing!.id }); if (!res.ok) return setError(res.error ?? ''); close(); router.refresh() }
  return <>{canEdit && <div className="row"><button type="button" className="btn btn-main" onClick={() => { setError(''); setAdding(true) }}>{t('asks.add')}</button></div>}
    <section className="list">{(rows.length > 0 || searched) && <Filters action={`/admin/price-lists/${listId}`}><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={searched} placeholder={t('lists.search.hint')} /></div><button className="btn">{t('common.search')}</button></Filters>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('lists.unit')}</th><th className="num">{t('lists.normal')}</th><th className="num">{t('lists.price')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><bdi>{r.name}</bdi>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}{r.sizes && <span className="muted"> · {t('asks.everySize')}</span>}<div className="muted"><span className="ltr">{r.sku}</span></div></td><td>{r.packName ? t('packs.of', { name: r.packName, size: qty(t, r.packSize!, r.measure) }) : one(r.measure)}{!r.current && <div className="problem">{t('asks.old')}</div>}</td>
      <td className="num">{money(normal(r, packOf(r)))}</td><td className="num"><strong>{money(r.price)}</strong>{r.packSize && <div className="muted">{money(priceForOne(r, r.measure))} {per(t, r.measure) || t('measure.each')}</div>}{r.cost !== null && priceForOne(r, r.measure) < r.cost && <div className="problem">{t('lists.belowCost', { cost: money(r.cost) })}</div>}</td>
      {canEdit && <td className="actions"><div className="row nowrap end">{r.current && <button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${nameOf(r)}`} onClick={() => change(r)}>{t('common.edit')}</button>}<button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${nameOf(r)}`} onClick={() => { setError(''); setRemoving(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t(searched ? 'stock.find.none' : 'lists.noItems')}</p>}</section>
    {canEdit && <SheetCard url={`${url}/sheet`} body={t('lists.sheet.body')} done="asks.imported" />}
    {adding && !editing && <Dialog title={t('asks.add')} onClose={close}><ItemPicker locationId="" all onPick={i => void pick(i)} />{error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button></div></Dialog>}
    {editing && <Dialog title={t(editing.fixed ? 'asks.edit' : 'asks.add')} onClose={close}><form className="stack" onSubmit={e => { e.preventDefault(); void save() }}><p><strong><bdi>{editing.name}</bdi></strong>{editing.size && !editing.every && <> · <bdi>{editing.size}</bdi></>}</p>
      {!editing.fixed && editing.variantId && <label className="tick"><input type="checkbox" checked={editing.every} onChange={e => setEditing({ ...editing, every: e.target.checked })} /><span>{t('asks.every')}</span></label>}
      <div className="grid2"><div className="field"><label htmlFor="list-pack">{t('lists.unit')}</label><select id="list-pack" value={editing.pack} disabled={editing.fixed} onChange={e => setEditing({ ...editing, pack: e.target.value })}><option value="">{one(editing.measure)}</option>{editing.packs.map(p => <option key={p.name} value={p.name}>{t('packs.of', { name: p.name, size: qty(t, p.size, editing.measure) })}</option>)}</select></div>
        <div className="field"><label htmlFor="list-price">{t('lists.price')}</label><MoneyInput id="list-price" required autoFocus cents={editing.price} onCents={price => setEditing({ ...editing, price })} /><small>{t('lists.normalIs', { amount: money(normal(editing, editing.packs.find(p => p.name === editing.pack) ?? null)) })}</small></div></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button></div></form></Dialog>}
    {removing && <Confirm title={t('asks.remove', { name: nameOf(removing) })} body={t('lists.remove.body')} action={t('common.delete')} busy={busy} error={error} onYes={remove} onClose={() => setRemoving(null)} />}{confirm}</>
}
