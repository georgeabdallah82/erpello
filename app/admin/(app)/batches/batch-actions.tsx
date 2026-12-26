'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { ItemPicker } from '@/components/item-picker'
import { QtyInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import type { Found } from '@/lib/stock-list'

const URL = '/api/admin/batches'
function Buttons({ busy, action, onClose }: { busy: boolean; action: string; onClose: () => void }) {
  const { t } = useI18n()
  return <div className="row"><button className="btn btn-main" disabled={busy}>{action}</button><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button></div>
}
export function RecordBatch({ locations, today }: { locations: { id: string; name: string }[]; today: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [open, setOpen] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('')
  const empty = { lot: '', expiresOn: '', receivedOn: today, note: '' }
  const [locationId, setLocation] = useState(locations[0].id), [item, setItem] = useState<Found | null>(null), [n, setN] = useState<number | null>(null), [form, setForm] = useState(empty)
  const name = item && (item.size ? `${item.name}, ${item.size}` : item.name)
  const box = (key: keyof typeof empty, more: object) => <input id={`batch-${key}`} value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} {...more} />
  return <><button type="button" className="btn btn-main" onClick={() => { setOpen(true); setError(''); setDone(''); setItem(null); setN(null); setForm(empty) }}>{t('batches.add')}</button>{done && <div className="note note-ok" role="status">{done}</div>}
    {open && <Dialog title={t('batches.add')} onClose={() => setOpen(false)}><p>{t('batches.add.hint')}</p>
      {locations.length > 1 && <div className="field"><label htmlFor="batch-location">{t('stock.location')}</label><select id="batch-location" value={locationId} onChange={e => { setLocation(e.target.value); setItem(null) }}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
      {!item ? <><ItemPicker locationId={locationId} onPick={setItem} /><div className="row"><button type="button" className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button></div></> : <form className="stack" onSubmit={async e => {
        e.preventDefault(); setError('')
        const res = await run(URL, 'POST', { productId: item.productId, variantId: item.variantId, measure: item.measure, locationId, quantity: n, ...form })
        if (!res.ok) return setError(res.error ?? '')
        setDone(t('batches.saved', { lot: res.data.lot })); setOpen(false); router.refresh()
      }}>
        <div className="row"><strong><bdi>{name}</bdi></strong><span className="muted">{t('stock.onHand')}: {qty(t, item.onHand, item.measure)}</span><button type="button" className="btn btn-small" onClick={() => setItem(null)}>{t('stock.change')}</button></div>
        <div className="grid2"><div className="field"><label htmlFor="batch-lot">{t('batches.lot')}</label>{box('lot', { required: true, maxLength: 60, dir: 'auto', autoFocus: true })}</div>
          <div className="field"><label htmlFor="batch-expiresOn">{t('batches.expires')} <span className="muted">({t('common.optional')})</span></label>{box('expiresOn', { type: 'date', min: '2000-01-01', max: '2099-12-31' })}</div>
          <div className="field"><label htmlFor="batch-n">{t('batches.howMany')}</label><QtyInput measure={item.measure} id="batch-n" required value={n} onValue={setN} /></div>
          <div className="field"><label htmlFor="batch-receivedOn">{t('batches.receivedOn')}</label>{box('receivedOn', { type: 'date', required: true, max: today })}</div></div>
        <div className="field"><label htmlFor="batch-note">{t('batches.note')} <span className="muted">({t('common.optional')})</span></label>{box('note', { maxLength: 200, dir: 'auto' })}</div>
        {error && <p className="note note-bad" role="alert">{error}</p>}<Buttons busy={busy} action={t('common.save')} onClose={() => setOpen(false)} /></form>}
    </Dialog>}{confirm}</>
}

type Batch = { measure: string; id: string; name: string; lot: string; expiresOn: string; remaining: number; note: string; expired: boolean }
export function BatchActions({ batch }: { batch: Batch }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [open, setOpen] = useState<'write-off' | 'edit' | 'delete' | null>(null), [error, setError] = useState('')
  const [form, setForm] = useState(batch), [n, setN] = useState<number | null>(null), [reason, setReason] = useState(''), of = `${batch.name}, ${batch.lot}`
  const start = (what: typeof open) => { setError(''); setForm(batch); setN(batch.remaining); setReason(batch.expired ? t('batches.expired') : ''); setOpen(what) }
  const send = async (method: string, body: object) => {
    setError('')
    const res = await run(URL, method, { id: batch.id, ...body })
    if (res.ok) setOpen(null); else setError(res.error ?? '')
    if (res.ok || res.status === 409) router.refresh()
  }
  const button = (what: 'write-off' | 'edit' | 'delete', label: string, more = '') => <button type="button" className={`btn btn-small${more}`} aria-label={`${label}: ${of}`} onClick={() => start(what)}>{label}</button>
  return <><div className="row nowrap end">{batch.remaining > 0 && button('write-off', t('batches.writeOff'))}{button('edit', t('common.edit'))}{button('delete', t('common.delete'), ' btn-danger')}</div>
    {open === 'write-off' && <Dialog title={`${t('batches.writeOff')}: ${of}`} onClose={() => setOpen(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void send('PATCH', { action: 'write-off', quantity: n, reason }) }}>
      <p>{t('batches.writeOff.body', { count: qty(t, batch.remaining, batch.measure) })}</p>
      <div className="field"><label htmlFor="off-n">{t('stock.quantity')}</label><QtyInput measure={batch.measure} id="off-n" required value={n} onValue={setN} /></div>
      <div className="field"><label htmlFor="off-why">{t('stock.reason')}</label><input id="off-why" dir="auto" required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<Buttons busy={busy} action={t('batches.writeOff')} onClose={() => setOpen(null)} /></form></Dialog>}
    {open === 'edit' && <Dialog title={`${t('common.edit')}: ${of}`} onClose={() => setOpen(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void send('PATCH', { lot: form.lot, expiresOn: form.expiresOn, note: form.note, remaining: n, seen: batch.remaining }) }}>
      <div className="grid2"><div className="field"><label htmlFor="edit-lot">{t('batches.lot')}</label><input id="edit-lot" dir="auto" required maxLength={60} value={form.lot} onChange={e => setForm({ ...form, lot: e.target.value })} /></div>
        <div className="field"><label htmlFor="edit-day">{t('batches.expires')} <span className="muted">({t('common.optional')})</span></label><input id="edit-day" type="date" min="2000-01-01" max="2099-12-31" value={form.expiresOn} onChange={e => setForm({ ...form, expiresOn: e.target.value })} /></div></div>
      <div className="field"><label htmlFor="edit-n">{t('batches.left')}</label><QtyInput measure={batch.measure} id="edit-n" required value={n} onValue={setN} /><small>{t('batches.left.hint')}</small></div>
      <div className="field"><label htmlFor="edit-note">{t('batches.note')} <span className="muted">({t('common.optional')})</span></label><input id="edit-note" dir="auto" maxLength={200} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<Buttons busy={busy} action={t('common.save')} onClose={() => setOpen(null)} /></form></Dialog>}
    {open === 'delete' && <Confirm title={t('batches.delete', { lot: batch.lot })} body={error || t('batches.delete.body')} action={t('common.delete')} busy={busy} onYes={() => void send('DELETE', {})} onClose={() => setOpen(null)} />}
    {confirm}</>
}
