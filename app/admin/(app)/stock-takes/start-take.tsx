'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export function StartTake({ locations }: { locations: { id: string; name: string; fresh: boolean }[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [locationId, setLocation] = useState(locations[0].id), [note, setNote] = useState(''), [opening, setOpening] = useState(locations[0].fresh)
  const fresh = locations.find(l => l.id === locationId)?.fresh ?? false
  const start = async () => { setError(''); const res = await run('/api/admin/stock-takes', 'POST', { locationId, note, opening: fresh && opening }); if (res.ok) router.push(`/admin/stock-takes/${res.data.id}`); else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-main" onClick={() => { setError(''); setOpen(true) }}>{t('takes.start')}</button>
    {open && <Dialog title={t('takes.start')} onClose={() => setOpen(false)}><form className="stack" onSubmit={e => { e.preventDefault(); void start() }}>
      <div className="field"><label htmlFor="take-location">{t('stock.location')}</label><select id="take-location" value={locationId} onChange={e => { setLocation(e.target.value); setOpening(locations.find(l => l.id === e.target.value)?.fresh ?? false) }}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
      {fresh && <label className="tick"><input type="checkbox" checked={opening} onChange={e => setOpening(e.target.checked)} /><span>{t('takes.opening')}<small>{t('takes.opening.hint')}</small></span></label>}
      <div className="field"><label htmlFor="take-note">{t('transfers.notes')}</label><input id="take-note" dir="auto" maxLength={200} value={note} onChange={e => setNote(e.target.value)} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('takes.start')}</button><button type="button" className="btn" onClick={() => setOpen(false)}>{t('common.cancel')}</button></div></form></Dialog>}
    {confirm}</>
}
