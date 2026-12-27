'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { ItemPicker } from '@/components/item-picker'
import { QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { addUp, anySum, qty, scaleOf, sumText, type Measure } from '@/lib/measures'
import type { Found } from '@/lib/stock-list'
import { TRANSFER_PILL } from './pill'

type Line = { measure: Measure; id: string; productId: string; variantId: string | null; name: string; size: string | null; sku: string; quantity: number | null; received: number | null; free: number | null; numbered?: boolean; away?: string[] }
type Transfer = { id: string; reference: string; status: keyof typeof TRANSFER_PILL; updatedAt: string; fromId: string; toId: string; notes: string; lines: Line[] }
export function TransferForm({ transfer, locations, canEdit }: { transfer: Transfer | null; locations: { id: string; name: string }[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [fromId, setFrom] = useState(transfer?.fromId ?? locations[0]?.id ?? ''), [toId, setTo] = useState(transfer?.toId ?? (locations.length === 2 ? locations[1].id : '')), [notes, setNotes] = useState(transfer?.notes ?? '')
  const onWay = transfer?.status === 'IN_TRANSIT', draft = !transfer || transfer.status === 'DRAFT', edit = draft && canEdit
  // What arrived starts as everything that was sent.
  const [lines, setLines] = useState<Line[]>(() => (transfer?.lines ?? []).map(l => (onWay ? { ...l, received: l.quantity } : l)))
  const [dirty, setDirty] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState<'send' | 'cancel' | 'receive' | null>(null), [codes, setCodes] = useState<Record<string, string[]>>({}), [seen, setSeen] = useState(transfer?.updatedAt)
  useLeaveGuard(dirty)
  const touch = () => { setDirty(true); setError('') }, set = (l: Line, next: Partial<Line>) => { touch(); setLines(all => all.map(x => (x === l ? { ...x, ...next } : x))) }
  // A scanned box adds what is in it.
  const add = (i: Found) => {
    const more = i.pack?.size ?? scaleOf(i.measure)
    touch()
    setLines(all => all.some(l => l.productId === i.productId && l.variantId === i.variantId) ? all.map(l => (l.productId === i.productId && l.variantId === i.variantId ? { ...l, quantity: (l.quantity ?? 0) + more } : l)) : [...all, { id: `${i.productId}:${i.variantId ?? ''}`, productId: i.productId, variantId: i.variantId, name: i.name, size: i.size, sku: i.sku, measure: i.measure, quantity: more, received: 0, free: i.free, numbered: i.serials }])
  }
  // Another shelf has other stock: what is free there is shown again once saved.
  const moveFrom = (id: string) => { touch(); if (id === toId) setTo(fromId); setFrom(id); setLines(all => all.map(l => ({ ...l, free: null }))) }
  const call = async (action: string, body: object = {}) => {
    setError('')
    const res = await run(transfer ? `/api/admin/transfers/${transfer.id}` : '/api/admin/transfers', transfer ? 'PATCH' : 'POST', { action, seen, ...body })
    if (!res.ok) setError(res.error ?? '')
    return res
  }
  const saveNow = () => call('save', { fromId, toId, notes, lines: lines.map(({ productId, variantId, quantity, measure }) => ({ productId, variantId, quantity, measure })) })
  const save = async () => { const res = await saveNow(); if (!res.ok) return; setDirty(false); if (transfer) router.refresh(); else router.replace(`/admin/transfers/${res.data.id}`) }
  const send = async () => {
    setAsk(null)
    let now = seen
    // Saved first. If it then can't be sent (not enough stock, for one), the page goes on from what was saved.
    if (dirty) { const saved = await saveNow(); if (!saved.ok) return; now = saved.data.updatedAt; setSeen(now); setDirty(false) }
    if ((await call('send', { seen: now, serials: codes })).ok) router.refresh()
  }
  const act = async (action: 'receive' | 'cancel') => {
    setAsk(null)
    const res = await call(action, action === 'receive' ? { received: Object.fromEntries(lines.map(l => [l.id, l.received])), lost: codes } : {})
    if (res.ok) { setDirty(false); router.refresh() }
  }
  const lost = addUp(onWay ? lines.map(l => ({ n: (l.quantity ?? 0) - (l.received ?? 0), measure: l.measure })) : []), missing = anySum(lost), shown = draft || onWay || transfer!.status === 'RECEIVED'
  // Which pieces go, or which did not come, of goods with a number on each.
  const unit = (l: Line) => `${l.productId}:${l.variantId ?? ''}`, going = lines.filter(l => l.numbered && l.quantity), gone = lines.filter(l => l.away?.length && (l.received ?? 0) < (l.quantity ?? 0))
  const numbers = (of: Line[], box: (l: Line) => React.ReactNode) => <>{of.map(l => <div key={l.id} className="stack"><strong><bdi>{[l.name, l.size].filter(Boolean).join(', ')}</bdi></strong>{box(l)}</div>)}</>, chosen = (l: Line) => ({ name: [l.name, l.size].filter(Boolean).join(', '), value: codes[unit(l)] ?? [], onChange: (next: string[]) => setCodes({ ...codes, [unit(l)]: next }) })
  const asking = (title: string, body: string, yes: () => void, inside: React.ReactNode) => <Dialog title={title} onClose={() => setAsk(null)}><p>{body}</p>{inside}<div className="row"><button type="button" className="btn btn-main" disabled={busy} onClick={yes}>{title}</button><button type="button" className="btn" onClick={() => setAsk(null)}>{t('common.cancel')}</button></div></Dialog>
  const place = (id: string, label: 'transfers.from' | 'transfers.to', value: string, on: (v: string) => void) => <div className="field"><label htmlFor={id}>{t(label)}</label><select id={id} required disabled={!edit} value={value} onChange={e => on(e.target.value)}><option value="" disabled>{t('transfers.choose')}</option>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
  return <>{!transfer && <div className="page-head"><h1>{t('transfers.add')}</h1></div>}
    <section className="card"><div className="grid2">{place('from', 'transfers.from', fromId, moveFrom)}{place('to', 'transfers.to', toId, v => { touch(); if (v === fromId) setFrom(toId); setTo(v) })}</div>
      <div className="field"><label htmlFor="notes">{t('transfers.notes')}</label><input id="notes" dir="auto" maxLength={500} disabled={!edit} value={notes} onChange={e => { touch(); setNotes(e.target.value) }} /></div></section>
    <section className="card"><h2>{t('transfers.items')}</h2>
      {edit && <ItemPicker locationId={fromId} onPick={add} />}
      {onWay && canEdit && <p>{t('transfers.receive.how')}</p>}
      {lines.length > 0 ? <div className="table-wrap inputs"><table><thead><tr><th>{t('products.product')}</th>{draft && <th className="num">{t('transfers.freeThere')}</th>}<th className="num">{t(draft ? 'stock.quantity' : 'transfers.sent')}</th>{!draft && shown && <th className="num">{t('transfers.arrived')}</th>}{edit && <th aria-label={t('common.delete')} />}</tr></thead><tbody>{lines.map(l => { const name = [l.name, l.size].filter(Boolean).join(', '); return <tr key={l.id}>
        <td><bdi>{l.name}</bdi>{l.size && <span className="muted"> · <bdi>{l.size}</bdi></span>}<div className="muted"><span className="ltr">{l.sku}</span></div></td>
        {draft && <td className="num">{l.free === null ? '–' : <span className={(l.quantity ?? 0) > l.free ? 'problem' : undefined}>{qty(t, l.free, l.measure)}</span>}</td>}
        <td className="num">{edit ? <QtyInput measure={l.measure} aria-label={`${t('stock.quantity')}: ${name}`} value={l.quantity} onValue={quantity => set(l, { quantity })} /> : qty(t, l.quantity ?? 0, l.measure)}</td>
        {!draft && shown && <td className="num">{onWay ? (canEdit ? <QtyInput measure={l.measure} aria-label={`${t('transfers.arrived')}: ${name}`} value={l.received} onValue={received => set(l, { received })} /> : '–') : qty(t, l.received ?? 0, l.measure)}</td>}
        {edit && <td className="actions"><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${name}`} onClick={() => { touch(); setLines(all => all.filter(x => x !== l)) }}>{t('common.delete')}</button></td>}</tr> })}</tbody></table></div> : <p className="muted">{t('transfers.noItems')}</p>}
      {onWay && missing && <p className="note">{t('transfers.missing', { count: sumText(t, lost) })}</p>}
    </section>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    {canEdit && (draft || onWay) && <div className="row">
      {edit && <button type="button" className={transfer ? 'btn' : 'btn btn-main'} disabled={busy || !lines.length || (!!transfer && !dirty)} onClick={save}>{t('transfers.save')}</button>}
      {transfer && draft && <button type="button" className="btn btn-main" disabled={busy || !lines.length} onClick={() => setAsk('send')}>{t('transfers.send')}</button>}
      {onWay && <button type="button" className="btn btn-main" disabled={busy} onClick={() => (missing ? setAsk('receive') : void act('receive'))}>{t('transfers.receive')}</button>}
      {transfer && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setAsk('cancel')}>{t(onWay ? 'transfers.sendBack' : 'transfers.cancel')}</button>}
    </div>}
    {ask === 'send' && going.length > 0 && asking(t('transfers.send'), t('serials.send.body'), () => void send(), numbers(going, l => <Serials {...chosen(l)} need={l.quantity ?? 0} shelf={{ productId: l.productId, variantId: l.variantId, locationId: fromId }} />))}
    {ask === 'receive' && gone.length > 0 && asking(t('transfers.receive'), t('serials.lost.body'), () => void act('receive'), numbers(gone, l => <Serials {...chosen(l)} most={(l.quantity ?? 0) - (l.received ?? 0)} among={l.away} />))}
    {ask === 'send' && !going.length && <Confirm title={t('transfers.send')} body={t('transfers.send.body')} action={t('transfers.send')} busy={busy} onYes={send} onClose={() => setAsk(null)} />}
    {ask === 'receive' && !gone.length && <Confirm title={t('transfers.receive')} body={t('transfers.missing', { count: sumText(t, lost) })} action={t('transfers.receive')} busy={busy} onYes={() => act('receive')} onClose={() => setAsk(null)} />}
    {ask === 'cancel' && <Confirm title={t(onWay ? 'transfers.sendBack' : 'transfers.cancel')} body={t(onWay ? 'transfers.sendBack.body' : 'transfers.cancel.body')} action={t(onWay ? 'transfers.sendBack' : 'transfers.cancel')} busy={busy} onYes={() => act('cancel')} onClose={() => setAsk(null)} />}
    {confirm}</>
}
