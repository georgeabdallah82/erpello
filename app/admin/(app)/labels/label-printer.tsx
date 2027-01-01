'use client'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ItemPicker } from '@/components/item-picker'
import { useFeature } from '@/components/features'
import { NumInput } from '@/components/num-input'
import { shownCompany, useSend } from '@/components/use-send'
import { gtinTypo } from '@/lib/barcode-codes'
import type { LabelItem } from '@/lib/barcodes'
import { canEncode, code128Path } from '@/lib/code128'
import { useI18n } from '@/lib/i18n/client'
import { LABEL_LAYOUTS, MAX_EACH, MAX_LABELS, labelPages, moduleWidthMm, sideMm, type LabelLayoutKey } from '@/lib/labels'
import { per, scaleOf } from '@/lib/measures'
import { formatMoney } from '@/lib/money'

type Row = LabelItem & { count: number }
const key = (i: { productId: string; variantId: string | null }) => `${i.productId}:${i.variantId ?? ''}`
const LAYOUTS = Object.keys(LABEL_LAYOUTS) as LabelLayoutKey[]
function Label({ item, layout, showPrice, shelf }: { item: LabelItem; layout: LabelLayoutKey; showPrice: boolean; shelf: boolean }) {
  const { t, locale } = useI18n(), size = LABEL_LAYOUTS[layout], bars = code128Path(item.code, 40)
  // On a shelf people read the price from a step away; the barcode is only for the shop.
  if (shelf) return <div className={size.h < 32 ? 'label label-shelf label-small' : 'label label-shelf'} style={{ inlineSize: `${size.w}mm`, blockSize: `${size.h}mm`, paddingInline: `${sideMm(layout)}mm` }}>
    <span className="label-name"><bdi>{item.name}</bdi>{item.size && <> <bdi>{item.size}</bdi></>}</span><strong>{formatMoney(item.price, locale)}{scaleOf(item.measure) !== 1 && <small> {per(t, item.measure)}</small>}</strong>
    <svg viewBox={`0 0 ${bars.width} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={bars.d} fill="#000" /></svg></div>
  return <div className={size.h < 32 ? 'label label-small' : 'label'} style={{ inlineSize: `${size.w}mm`, blockSize: `${size.h}mm`, paddingInline: `${sideMm(layout)}mm` }}>
    <div className="label-top"><span className="label-name"><bdi>{item.name}</bdi>{item.size && <> <bdi>{item.size}</bdi></>}</span>{showPrice && <strong>{formatMoney(item.price, locale)}{scaleOf(item.measure) !== 1 && <small> {per(t, item.measure)}</small>}</strong>}</div>
    <svg viewBox={`0 0 ${bars.width} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={bars.d} fill="#000" /></svg><div className="label-code ltr">{item.code}</div></div>
}

export function LabelPrinter({ start, locations, canGive }: { start: LabelItem[]; locations: { id: string; name: string }[]; canGive: boolean }) {
  const { t } = useI18n(), { run, busy, confirm } = useSend()
  const [rows, setRows] = useState<Row[]>(() => start.map(i => ({ ...i, count: 1 }))), [layout, setLayout] = useState<LabelLayoutKey>('a4_24'), [showPrice, setShowPrice] = useState(true), hasShelf = useFeature('shelfLabels'), [forShelf, setShelf] = useState(false), shelf = hasShelf && forShelf
  const [error, setError] = useState(''), [note, setNote] = useState(''), [loading, setLoading] = useState(false), [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  // `each`: how many labels a new line starts with. A line that is there already stays, and one more is printed of it.
  const add = async (query: Record<string, string>, each: (i: LabelItem) => number) => {
    setError(''); setNote(''); setLoading(true)
    try {
      const res = await fetch(`/api/admin/labels?${new URLSearchParams(query)}`, { headers: shownCompany() }), data = await res.json()
      if (!res.ok) return setError(data.error || t('error.generic'))
      const items = data.items as LabelItem[]
      if (!items.length) setNote(t('labels.nothing')); else if (data.more) setNote(t('labels.more', { count: items.length }))
      setRows(now => { const next = new Map(now.map(r => [key(r), r])); for (const i of items) { const was = next.get(key(i)); next.set(key(i), { ...i, count: was ? Math.min(MAX_EACH, query.product ? was.count + 1 : was.count) : Math.min(MAX_EACH, each(i)) }) } return [...next.values()] })
    } catch { setError(t('error.network')) } finally { setLoading(false) }
  }
  const missing = rows.filter(r => !r.hasBarcode)
  const give = async () => {
    setError(''); setNote('')
    const res = await run('/api/admin/labels', 'POST', { items: missing.map(({ productId, variantId }) => ({ productId, variantId })) })
    if (!res.ok) return setError(res.error ?? '')
    const given = new Map((res.data.given as { productId: string; variantId: string | null; code: string }[]).map(g => [key(g), g.code]))
    setRows(now => now.map(r => (given.has(key(r)) ? { ...r, code: given.get(key(r))!, hasBarcode: true } : r))); setNote(t('labels.given', { count: given.size }))
  }
  const labels = useMemo(() => rows.flatMap(r => (canEncode(r.code) ? Array.from({ length: Math.min(MAX_EACH, r.count) }, () => r) : [])), [rows]), tooMany = labels.length > MAX_LABELS
  const pages = useMemo(() => (tooMany ? [] : labelPages(labels, layout)), [labels, layout, tooMany]), size = LABEL_LAYOUTS[layout]
  const set = (r: Row, count: number) => setRows(now => now.map(x => (key(x) === key(r) ? { ...x, count: Math.max(0, Math.min(MAX_EACH, Math.trunc(count))) } : x)))
  return <>
    <section className="card"><h2>{t('labels.items')}</h2><ItemPicker locationId={locations[0]?.id ?? ''} all onPick={i => void add({ product: i.productId, ...(i.variantId ? { variant: i.variantId } : {}) }, () => 1)} />
      <div className="row">{locations.map(l => <button key={l.id} type="button" className="btn" disabled={loading} onClick={() => void add({ location: l.id }, i => (scaleOf(i.measure) === 1 ? i.onHand : 1))}>{t('labels.addStock', { name: l.name })}</button>)}<button type="button" className="btn" disabled={loading} onClick={() => void add({ missing: '1' }, () => 1)}>{t('labels.addMissing')}</button></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}{note && <p className="note" role="status">{note}</p>}
      {canGive && missing.length > 0 && <div className="note stack"><p>{t('labels.give.body', { count: missing.length })}</p><div className="row"><button type="button" className="btn" disabled={busy} onClick={() => void give()}>{t('labels.give')}</button></div></div>}
      {rows.length ? <><div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th>{t('labels.code')}</th><th className="num">{t('labels.count')}</th><th aria-label={t('labels.remove')} /></tr></thead><tbody>{rows.map(r => { const name = r.size ? `${r.name}, ${r.size}` : r.name, ok = canEncode(r.code); return <tr key={key(r)}>
        <td><bdi>{r.name}</bdi>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}</td>
        <td><span className="ltr">{r.code}</span>{!r.hasBarcode && <div className="muted">{t('labels.sku')}</div>}{!ok && <div className="bad">{t('labels.cannot')}</div>}{ok && r.hasBarcode && gtinTypo(r.code) && <div className="bad">{t('labels.typo')}</div>}{ok && moduleWidthMm(r.code, layout) < 0.25 && <div className="bad">{t('labels.thin')}</div>}</td>
        <td className="num"><NumInput aria-label={`${t('labels.count')}: ${name}`} disabled={!ok} value={ok ? r.count : 0} onValue={n => set(r, n ?? 0)} /></td><td className="actions"><button type="button" className="btn btn-small" aria-label={`${t('labels.remove')}: ${name}`} onClick={() => setRows(now => now.filter(x => x !== r))}>{t('labels.remove')}</button></td></tr> })}</tbody></table></div>
        <div className="row"><button type="button" className="btn btn-small" onClick={() => setRows(now => now.map(r => ({ ...r, count: 1 })))}>{t('labels.one')}</button><button type="button" className="btn btn-small" onClick={() => setRows([])}>{t('labels.clear')}</button></div></> : <p>{t('labels.empty')}</p>}
    </section>
    <section className="card"><h2>{t('labels.print.title')}</h2>
      <div className="field"><label htmlFor="layout">{t('labels.size')}</label><select id="layout" value={layout} onChange={e => setLayout(e.target.value as LabelLayoutKey)}>{LAYOUTS.map(k => <option key={k} value={k}>{t(`labels.layout.${k}`)}</option>)}</select></div>
      {hasShelf && <div className="field"><label htmlFor="label-kind">{t('labels.kind')}</label><select id="label-kind" value={shelf ? 'shelf' : 'item'} onChange={e => setShelf(e.target.value === 'shelf')}><option value="item">{t('labels.kind.item')}</option><option value="shelf">{t('labels.kind.shelf')}</option></select></div>}
      {!shelf && <label className="tick"><input type="checkbox" checked={showPrice} onChange={e => setShowPrice(e.target.checked)} /><span>{t('labels.price')}</span></label>}
      {tooMany ? <p className="note note-bad" role="alert">{t('labels.tooManyLabels', { count: labels.length, max: MAX_LABELS })}</p> : labels.length > 0 && <><div className="label-preview">{labels.slice(0, 3).map((r, i) => <Label key={i} item={r} layout={layout} showPrice={showPrice} shelf={shelf} />)}</div><p>{t('labels.total', { count: labels.length, pages: pages.length })}</p></>}
      <p className="muted">{t('labels.print.hint', { paper: size.paper })}</p>
      <div className="row"><button type="button" className="btn btn-main" disabled={!pages.length} onClick={() => window.print()}>{t('labels.print')}</button></div>
    </section>
    {confirm}{ready && createPortal(<div className="label-print" aria-hidden="true"><style>{`@media print { @page { size: ${size.page}; margin: 0; } }`}</style>{pages.map((page, p) => <div key={p} className="label-page" style={{ gridTemplateColumns: `repeat(${size.cols}, ${size.w}mm)`, gridAutoRows: `${size.h}mm` }}>{page.map((r, i) => <Label key={i} item={r} layout={layout} showPrice={showPrice} shelf={shelf} />)}</div>)}</div>, document.body)}
  </>
}
