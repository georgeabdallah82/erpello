'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; address: string; phone: string; isDefault: boolean; active: boolean }
export function LocationsAdmin({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/locations', method, body); if (res.ok) { setEditing(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const open = (row: Row) => { setError(''); setEditing(row) }, was = rows.find(r => r.id === editing?.id)
  return <><div className="page-head"><div><h1>{t('page.locations')}</h1><p>{t('locations.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => open({ id: '', name: '', address: '', phone: '', isDefault: !rows.length, active: true })}>{t('locations.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('company.address')}</th><th>{t('common.phone')}</th><th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong></td><td><bdi>{r.address}</bdi></td><td><span className="ltr">{r.phone}</span></td>
      <td><div className="row">{r.isDefault && <span className="pill pill-wait">{t('locations.usual')}</span>}<span className={r.active ? 'pill pill-ok' : 'pill'}>{t(r.active ? 'locations.on' : 'locations.offState')}</span></div></td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('locations.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'locations.edit' : 'locations.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', editing) }}>
      <div className="field"><label htmlFor="location-name">{t('common.name')}</label><input id="location-name" dir="auto" required maxLength={80} placeholder={t('locations.name.hint')} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="location-address">{t('company.address')}</label><input id="location-address" dir="auto" maxLength={300} value={editing.address} onChange={e => setEditing({ ...editing, address: e.target.value })} /></div>
      <div className="field"><label htmlFor="location-phone">{t('common.phone')}</label><input id="location-phone" type="tel" dir="ltr" maxLength={40} value={editing.phone} onChange={e => setEditing({ ...editing, phone: e.target.value })} /></div>
      <label className="tick"><input type="checkbox" checked={editing.isDefault} disabled={was ? was.isDefault : !rows.length} onChange={e => setEditing({ ...editing, isDefault: e.target.checked })} /><span>{t('locations.usual')}<small>{t('locations.usual.hint')}</small></span></label>
      {editing.id && <label className="tick"><input type="checkbox" checked={editing.active} onChange={e => setEditing({ ...editing, active: e.target.checked })} /><span>{t('locations.on')}<small>{t('locations.on.hint')}</small></span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('locations.delete', { name: deleting.name })} body={t('locations.delete.body')} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
