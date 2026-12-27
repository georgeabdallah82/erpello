'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { ItemPicker } from '@/components/item-picker'
import { Serials } from '@/components/serials'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import type { Found } from '@/lib/stock-list'

const URL = '/api/admin/serials'
const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
// The numbers of pieces that are on a shelf already.
export function AddSerials({ locations }: { locations: { id: string; name: string }[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [open, setOpen] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('')
  const [locationId, setLocation] = useState(locations[0].id), [item, setItem] = useState<Found | null>(null), [codes, setCodes] = useState<string[]>([]), name = item ? [item.name, item.size].filter(Boolean).join(', ') : ''
  const pick = (i: Found) => { setCodes([]); setError(i.serials ? '' : t('serials.err.none', { name: i.name })); if (i.serials) setItem(i) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(URL, 'POST', { productId: item!.productId, variantId: item!.variantId, locationId, codes }); if (!res.ok) return setError(res.error ?? ''); setDone(t('serials.saved', { count: res.data.count, name: res.data.name })); setOpen(false); router.refresh() }
  return <><button type="button" className="btn btn-main" onClick={() => { setOpen(true); setError(''); setDone(''); setItem(null); setCodes([]) }}>{t('serials.write')}</button>{done && <div className="note note-ok" role="status">{done}</div>}
    {open && <Dialog title={t('serials.write')} onClose={() => setOpen(false)}><p>{t('serials.write.hint')}</p>
      {locations.length > 1 && <div className="field"><label htmlFor="serial-location">{t('stock.location')}</label><select id="serial-location" value={locationId} onChange={e => { setLocation(e.target.value); setItem(null) }}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
      {!item ? <><ItemPicker locationId={locationId} onPick={pick} /><Problem text={error} /><div className="row"><button type="button" className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button></div></> : <form className="stack" onSubmit={save}>
        <div className="row"><strong><bdi>{name}</bdi></strong><span className="muted">{t('stock.onHand')}: {qty(t, item.onHand, item.measure)}</span><button type="button" className="btn btn-small" onClick={() => setItem(null)}>{t('stock.change')}</button></div>
        <Serials name={name} value={codes} onChange={setCodes} /><Problem text={error} />
        <div className="row"><button className="btn btn-main" disabled={busy || !codes.length}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button></div></form>}
    </Dialog>}{confirm}</>
}
export function SerialActions({ id, code, fresh }: { id: string; code: string; fresh: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [open, setOpen] = useState<'off' | 'delete' | null>(null), [error, setError] = useState(''), [form, setForm] = useState({ reason: '', stock: true })
  const start = (what: typeof open) => { setError(''); setForm({ reason: '', stock: true }); setOpen(what) }
  const off = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(URL, 'PATCH', { id, ...form }); if (res.ok) { setOpen(null); router.refresh() } else setError(res.error ?? '') }
  const remove = async () => { setError(''); const res = await run(URL, 'DELETE', { id }); if (res.ok) router.push('/admin/serials'); else setError(res.error ?? '') }
  return <><button type="button" className="btn" onClick={() => start('off')}>{t('serials.off')}</button>{fresh && <button type="button" className="btn btn-danger" onClick={() => start('delete')}>{t('common.delete')}</button>}
    {open === 'off' && <Dialog title={`${t('serials.off')}: ${code}`} onClose={() => setOpen(null)}><form className="stack" onSubmit={off}><p>{t('serials.off.body')}</p>
      <div className="field"><label htmlFor="serial-why">{t('stock.reason')}</label><input id="serial-why" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>
      <label className="tick"><input type="checkbox" checked={form.stock} onChange={e => setForm({ ...form, stock: e.target.checked })} /><span>{t('serials.off.stock')}<small>{t('serials.off.stock.hint')}</small></span></label>
      <Problem text={error} /><div className="row"><button className="btn btn-danger" disabled={busy}>{t('serials.off')}</button><button type="button" className="btn" onClick={() => setOpen(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {open === 'delete' && <Confirm title={`${t('common.delete')}: ${code}`} body={error || t('serials.delete.body')} action={t('common.delete')} busy={busy} onYes={() => void remove()} onClose={() => setOpen(null)} />}{confirm}</>
}
