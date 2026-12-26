'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { FIELD_TYPES, type FieldType } from '@/lib/custom-fields'
import { hasMessage } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; type: string; used: number }
export function FieldsAdmin({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/custom-fields', method, body); if (res.ok) { setEditing(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const typeName = (type: string) => { const key = `fields.type.${type}`; return hasMessage(key) ? t(key) : type }
  return <><div className="page-head"><div><h1>{t('page.fields')}</h1><p>{t('fields.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => { setError(''); setEditing({ id: '', name: '', type: FIELD_TYPES[0], used: 0 }) }}>{t('fields.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('fields.type')}</th><th className="num">{t('fields.used')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong></td><td>{typeName(r.type)}</td><td className="num">{r.used}</td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => { setError(''); setEditing(r) }}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('fields.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'fields.edit' : 'fields.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', editing) }}>
      <div className="field"><label htmlFor="field-name">{t('common.name')}</label><input id="field-name" dir="auto" required maxLength={80} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="field-type">{t('fields.type')}</label><select id="field-type" value={editing.type} disabled={!!editing.id} onChange={e => setEditing({ ...editing, type: e.target.value as FieldType })}>{FIELD_TYPES.map(f => <option key={f} value={f}>{typeName(f)}</option>)}</select>{editing.id && <small>{t('fields.type.fixed')}</small>}</div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('fields.delete', { name: deleting.name })} body={t('fields.delete.body', { count: deleting.used })} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
