'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { QtyInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty, scaleOf } from '@/lib/measures'

type Row = { productId: string; variantId: string | null; size: string | null; sku: string; locationId: string; location: string; onHand: number; reserved: number; low: number | null }
const KINDS = ['count', 'add', 'remove', 'damage'] as const
export function StockItem({ rows, canEdit, sizes, measure }: { rows: Row[]; measure: string; canEdit: boolean; sizes: boolean }) {
  const { t } = useI18n(), show = (n: number) => qty(t, n, measure), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<{ row: Row; low: boolean } | null>(null), [error, setError] = useState('')
  const [kind, setKind] = useState<typeof KINDS[number]>('count'), [n, setN] = useState<number | null>(null), [reason, setReason] = useState('')
  const open = (row: Row, low: boolean) => { setError(''); setKind('count'); setN(low ? row.low : null); setReason(''); setEditing({ row, low }) }
  const save = async () => {
    const { row, low } = editing!, { productId, variantId, locationId } = row
    setError('')
    const res = await run('/api/admin/stock', low ? 'PATCH' : 'POST', { productId, variantId, locationId, measure, ...(low ? { level: n } : { kind, quantity: n, reason, seen: now!.onHand }) })
    if (res.ok) setEditing(null); else setError(res.error ?? '')
    if (res.ok || res.status === 409) router.refresh()
  }
  const name = (r: Row) => [r.size, r.location].filter(Boolean).join(', ')
  // As it is now, also after someone else's change.
  const now = editing && (rows.find(r => r.variantId === editing.row.variantId && r.locationId === editing.row.locationId) ?? editing.row)
  return <><div className="table-wrap"><table><thead><tr>{sizes && <th>{t('stock.size')}</th>}<th>{t('stock.location')}</th><th className="num">{t('stock.onHand')}</th><th className="num">{t('stock.reserved')}</th><th className="num">{t('stock.free')}</th><th className="num">{t('stock.low')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={`${r.variantId ?? ''}:${r.locationId}`}>
      {sizes && <td><bdi>{r.size}</bdi></td>}<td><bdi>{r.location}</bdi></td><td className="num"><strong>{show(r.onHand)}</strong></td><td className="num">{show(r.reserved)}</td><td className="num">{show(r.onHand - r.reserved)}</td><td className="num">{r.low === null ? t('common.none') : show(r.low)}</td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('stock.change')}: ${name(r)}`} onClick={() => open(r, false)}>{t('stock.change')}</button><button type="button" className="btn btn-small" aria-label={`${t('stock.low.set')}: ${name(r)}`} onClick={() => open(r, true)}>{t('stock.low.set')}</button></div></td>}</tr>)}</tbody></table></div>
    {editing && now && <Dialog title={`${t(editing.low ? 'stock.low.set' : 'stock.change')}: ${name(now)}`} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void save() }}>
      {!editing.low && <><p>{t('stock.now', { count: show(now.onHand), reserved: show(now.reserved) })}</p>
        <div className="field"><label htmlFor="kind">{t('stock.what')}</label><select id="kind" value={kind} onChange={e => setKind(e.target.value as typeof kind)}>{KINDS.map(k => <option key={k} value={k}>{t(`stock.kind.${k}`)}</option>)}</select></div></>}
      <div className="field"><label htmlFor="quantity">{t(editing.low ? 'stock.low' : kind === 'count' ? 'stock.kind.count.label' : 'stock.quantity')}</label><QtyInput id="quantity" measure={measure} required value={n} onValue={setN} />{!editing.low && scaleOf(measure) !== 1 && <small>{t('measure.weights')}</small>}{editing.low && <small>{t('stock.low.hint')}</small>}</div>
      {!editing.low && <div className="field"><label htmlFor="reason">{t('stock.reason')}</label><input id="reason" dir="auto" required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('stock.reason.hint')} /></div>}
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {confirm}</>
}
