'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import type { MessageKey } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; label: string; name: string; phone: string; line1: string; line2: string; city: string; region: string; notes: string; isDefault: boolean }
const EMPTY: Row = { id: '', label: '', name: '', phone: '', line1: '', line2: '', city: '', region: '', notes: '', isDefault: false }
export function Addresses({ customerId, rows, canEdit }: { customerId: string; rows: Row[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), url = `/api/admin/customers/${customerId}/addresses`
  const [editing, setEditing] = useState<Row | null>(null), [removing, setRemoving] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run(url, method, body); if (!res.ok) return setError(res.error ?? ''); setEditing(null); setRemoving(null); router.refresh() }
  const field = (key: 'label' | 'name' | 'phone' | 'line1' | 'line2' | 'city' | 'region' | 'notes', label: MessageKey, max: number, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: MessageKey) => <div className="field"><label htmlFor={`address-${key}`}>{t(label)}</label><input id={`address-${key}`} dir="auto" maxLength={max} value={editing![key]} onChange={e => setEditing({ ...editing!, [key]: e.target.value })} {...extra} />{hint && <small>{t(hint)}</small>}</div>
  return <section className="card"><div className="row spread"><h2>{t('customers.addresses')}</h2>{canEdit && <button type="button" className="btn" onClick={() => { setError(''); setEditing(EMPTY) }}>{t('customers.address.add')}</button>}</div>
    {rows.length ? <ul className="plain-list">{rows.map(a => <li key={a.id} className="row spread"><div><strong><bdi>{a.label || a.city}</bdi></strong> {a.isDefault && rows.length > 1 && <span className="pill">{t('customers.address.usual')}</span>}<div><bdi>{[a.line1, a.line2, a.city, a.region].filter(Boolean).join(t('common.comma'))}</bdi></div>{(a.name || a.phone) && <div className="muted"><bdi>{a.name}</bdi> <span className="ltr">{a.phone}</span></div>}{a.notes && <div className="muted"><bdi>{a.notes}</bdi></div>}</div>
      {canEdit && <div className="row"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${a.label || a.line1}`} onClick={() => { setError(''); setEditing(a) }}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${a.label || a.line1}`} onClick={() => { setError(''); setRemoving(a) }}>{t('common.delete')}</button></div>}</li>)}</ul> : <p className="muted">{t('customers.address.none')}</p>}
    {editing && <Dialog title={t(editing.id ? 'customers.address.edit' : 'customers.address.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change('POST', editing) }}>
      {field('line1', 'customers.address.line', 200, { required: true }, 'customers.address.line.hint')}{field('line2', 'customers.address.line2', 200)}<div className="grid2">{field('city', 'customers.city', 80, { required: true })}{field('region', 'customers.address.region', 80)}{field('name', 'customers.address.name', 120)}{field('phone', 'common.phone', 40, { type: 'tel', dir: 'ltr' })}</div>
      {field('label', 'customers.address.label', 60, {}, 'customers.address.label.hint')}{field('notes', 'customers.address.notes', 300)}
      {rows.length > 0 && !rows.some(r => r.id === editing.id && r.isDefault) && <label className="tick"><input type="checkbox" checked={editing.isDefault} onChange={e => setEditing({ ...editing, isDefault: e.target.checked })} /><span>{t('customers.address.makeUsual')}</span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {removing && <Confirm title={t('locations.delete', { name: removing.label || removing.line1 })} body={t('customers.address.delete.body')} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: removing.id })} onClose={() => setRemoving(null)} />}{confirm}</section>
}
