'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { DownloadButton } from '@/components/download-button'
import { ItemPicker } from '@/components/item-picker'
import { MoneyInput } from '@/components/num-input'
import { shownCompany, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { per, qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Pack } from '@/lib/packs'
import type { Found } from '@/lib/stock-list'
import type { SheetProblem } from '@/lib/supplier-prices'
import { priceForOne } from '@/lib/their-prices'

type Row = { id: string; productId: string; variantId: string | null; name: string; size: string | null; sku: string; sizes: boolean; measure: string; packName: string | null; packSize: number | null; price: number; supplierCode: string | null; current: boolean; lastPaid: number | null; updated: string }
type Editing = { productId: string; variantId: string | null; name: string; size: string | null; measure: string; packs: Pack[]; fixed: boolean; pack: string; price: number | null; code: string; every: boolean }
export function PriceList({ supplierId, locationId, rows, canEdit, searched }: { supplierId: string; locationId: string; rows: Row[]; canEdit: boolean; searched: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), url = `/api/admin/suppliers/${supplierId}/prices`
  const [adding, setAdding] = useState(false), [editing, setEditing] = useState<Editing | null>(null), [removing, setRemoving] = useState<Row | null>(null), [error, setError] = useState('')
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [problems, setProblems] = useState<{ rows: SheetProblem[]; more: number } | null>(null), [round, setRound] = useState(0)
  const money = (n: number) => formatMoney(n, locale), nameOf = (r: { name: string; size: string | null }) => [r.name, r.size].filter(Boolean).join(', '), one = (measure: string) => t(measure === 'PIECE' ? 'packs.piece' : `measure.${measure as 'KG'}`)
  const close = () => { setAdding(false); setEditing(null); setRemoving(null) }
  const pick = async (i: Found) => {
    setError('')
    try {
      const res = await fetch(`/api/admin/purchase-orders?${new URLSearchParams({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}) })}`, { headers: shownCompany() }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      setEditing({ productId: i.productId, variantId: i.variantId, name: i.name, size: i.size, measure: i.measure, packs: data.packs, fixed: false, pack: i.pack?.name ?? '', price: null, code: '', every: false })
    } catch { setError(t('error.network')) }
  }
  const change = (r: Row) => { setError(''); setNote(null); setEditing({ productId: r.productId, variantId: r.variantId, name: r.name, size: r.size, measure: r.measure, packs: r.packName ? [{ name: r.packName, size: r.packSize! }] : [], fixed: true, pack: r.packName ?? '', price: r.price, code: r.supplierCode ?? '', every: false }) }
  const save = async () => {
    const e = editing!; setError('')
    const res = await run(url, 'POST', { productId: e.productId, variantId: e.every ? null : e.variantId, pack: e.pack, price: e.price, code: e.code })
    if (!res.ok) return setError(res.error ?? '')
    close(); router.refresh()
  }
  const remove = async () => { setError(''); const res = await run(url, 'DELETE', { id: removing!.id }); if (!res.ok) return setError(res.error ?? ''); close(); router.refresh() }
  const upload = async (file: File | undefined) => {
    if (!file) return
    setNote(null); setProblems(null)
    let data: Blob
    try { data = new Blob([await file.arrayBuffer()]) } catch { return setNote({ ok: false, text: t('import.err.unreadable') }) }
    const res = await run(`${url}/sheet`, 'POST', data); setRound(r => r + 1)
    if (!res.ok) { if (res.error) setNote({ ok: false, text: res.error }); return }
    if (!res.data.done) return setProblems({ rows: res.data.problems, more: res.data.more })
    setNote({ ok: true, text: t('asks.imported', res.data.done) }); router.refresh()
  }
  return <>{canEdit && <div className="row"><button type="button" className="btn btn-main" onClick={() => { setError(''); setNote(null); setAdding(true) }}>{t('asks.add')}</button></div>}
    {(rows.length > 0 || searched) && <form className="row filters" action={`/admin/suppliers/${supplierId}`}><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={searched} placeholder={t('asks.search.hint')} /></div><button className="btn">{t('common.search')}</button></form>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('asks.code')}</th><th>{t('packs.unit')}</th><th className="num">{t('asks.price')}</th><th className="num">{t('asks.lastPaid')}</th><th>{t('asks.since')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}>
      <td><bdi>{r.name}</bdi>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}{r.sizes && <span className="muted"> · {t('asks.everySize')}</span>}<div className="muted"><span className="ltr">{r.sku}</span></div></td><td>{r.supplierCode && <span className="ltr">{r.supplierCode}</span>}</td>
      <td>{r.packName ? t('packs.of', { name: r.packName, size: qty(t, r.packSize!, r.measure) }) : one(r.measure)}{!r.current && <div className="problem">{t('asks.old')}</div>}</td>
      <td className="num">{money(r.price)}{r.packSize && <div className="muted">{money(priceForOne(r, r.measure))} {per(t, r.measure) || t('measure.each')}</div>}</td><td className="num">{r.lastPaid === null ? '–' : <>{money(r.lastPaid)}<div className="muted">{per(t, r.measure) || t('measure.each')}</div></>}</td><td>{r.updated}</td>
      {canEdit && <td className="actions"><div className="row nowrap end">{r.current && <button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${nameOf(r)}`} onClick={() => change(r)}>{t('common.edit')}</button>}<button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${nameOf(r)}`} onClick={() => { setError(''); setRemoving(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t(searched ? 'stock.find.none' : 'asks.empty')}</p>}
    {canEdit && <section className="card"><h2>{t('asks.sheet')}</h2><p>{t('asks.sheet.body')}</p><div className="row"><DownloadButton url={`${url}/sheet`} label={t('asks.sheet.download')} /></div>
      <div className="field"><label htmlFor="sheet">{t('asks.sheet.upload')}</label><input key={round} id="sheet" type="file" accept=".xlsx,.csv,text/csv" disabled={busy} onChange={e => void upload(e.target.files?.[0])} /></div>
      {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
      {problems && <div className="note note-bad" role="alert"><p>{t('asks.sheet.stop')}</p><ul>{problems.rows.map((p, i) => <li key={i}>{t('import.row')} {p.line}: {t(p.key, p.vars)}</li>)}</ul>{problems.more > 0 && <p>{t('takes.sheet.more', { count: problems.more })}</p>}</div>}</section>}
    {adding && !editing && <Dialog title={t('asks.add')} onClose={close}><ItemPicker locationId={locationId} all onPick={i => void pick(i)} />{error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button></div></Dialog>}
    {editing && <Dialog title={t(editing.fixed ? 'asks.edit' : 'asks.add')} onClose={close}><form className="stack" onSubmit={e => { e.preventDefault(); void save() }}>
      <p><strong><bdi>{editing.name}</bdi></strong>{editing.size && !editing.every && <> · <bdi>{editing.size}</bdi></>}</p>
      {!editing.fixed && editing.variantId && <label className="tick"><input type="checkbox" checked={editing.every} onChange={e => setEditing({ ...editing, every: e.target.checked })} /><span>{t('asks.every')}</span></label>}
      <div className="grid2"><div className="field"><label htmlFor="price-pack">{t('packs.unit')}</label><select id="price-pack" value={editing.pack} disabled={editing.fixed} onChange={e => setEditing({ ...editing, pack: e.target.value })}><option value="">{one(editing.measure)}</option>{editing.packs.map(p => <option key={p.name} value={p.name}>{t('packs.of', { name: p.name, size: qty(t, p.size, editing.measure) })}</option>)}</select></div>
        <div className="field"><label htmlFor="price">{t('asks.price')}</label><MoneyInput id="price" required autoFocus cents={editing.price} onCents={price => setEditing({ ...editing, price })} /><small>{t('asks.price.hint')}</small></div>
        <div className="field"><label htmlFor="price-code">{t('asks.code')} <span className="muted">({t('common.optional')})</span></label><input id="price-code" className="ltr" maxLength={60} value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /><small>{t('asks.code.hint')}</small></div></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button></div></form></Dialog>}
    {removing && <Confirm title={t('asks.remove', { name: nameOf(removing) })} body={t('asks.remove.body')} action={t('common.delete')} busy={busy} error={error} onYes={remove} onClose={() => setRemoving(null)} />}
    {confirm}</>
}
