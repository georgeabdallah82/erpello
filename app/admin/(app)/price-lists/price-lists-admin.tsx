'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; discountPercent: number | null; groupId: string; group: string; active: boolean; items: number; customers: number }
const EMPTY: Row = { id: '', name: '', discountPercent: 0, groupId: '', group: '', active: true, items: 0, customers: 0 }
export function PriceListsAdmin({ rows, groups, canEdit }: { rows: Row[]; groups: { id: string; name: string }[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/price-lists', method, body); if (!res.ok) return setError(res.error ?? ''); setEditing(null); setDeleting(null); if (method === 'POST') router.push(`/admin/price-lists/${res.data.id}`); else router.refresh() }
  return <><div className="page-head"><div><h1>{t('page.priceLists')}</h1><p>{t('lists.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => { setError(''); setEditing(EMPTY) }}>{t('lists.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th className="num">{t('lists.percent')}</th><th className="num">{t('lists.items')}</th><th>{t('lists.for')}</th><th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/price-lists/${r.id}`}><strong><bdi>{r.name}</bdi></strong></Link></td><td className="num">{r.discountPercent ? <span className="ltr">{`${r.discountPercent}%`}</span> : '–'}</td><td className="num">{r.items}</td>
      <td>{r.group && <div>{t('lists.group', { name: r.group })}</div>}{r.customers > 0 && <div>{t('lists.chosen', { count: r.customers })}</div>}{!r.group && !r.customers && <span className="muted">{t('lists.nobody')}</span>}</td><td><span className={r.active ? 'pill pill-ok' : 'pill'}>{t(r.active ? 'locations.on' : 'locations.offState')}</span></td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => { setError(''); setEditing(r) }}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('lists.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'lists.edit' : 'lists.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', editing) }}>
      <div className="field"><label htmlFor="list-name">{t('common.name')}</label><input id="list-name" dir="auto" required maxLength={80} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /><small>{t('lists.name.hint')}</small></div>
      <div className="field"><label htmlFor="list-percent">{t('lists.percent')}</label><NumInput id="list-percent" decimals value={editing.discountPercent} onValue={discountPercent => setEditing({ ...editing, discountPercent })} /><small>{t('lists.percent.hint')}</small></div>
      <div className="field"><label htmlFor="list-group">{t('lists.forGroup')}</label><select id="list-group" value={editing.groupId} onChange={e => setEditing({ ...editing, groupId: e.target.value })}><option value="">{t('lists.forGroup.none')}</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select><small>{t('lists.forGroup.hint')}</small></div>
      {editing.id && <label className="tick"><input type="checkbox" checked={editing.active} onChange={e => setEditing({ ...editing, active: e.target.checked })} /><span>{t('locations.on')}<small>{t('lists.on.hint')}</small></span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('locations.delete', { name: deleting.name })} body={t('lists.delete.body', { items: deleting.items, customers: deleting.customers })} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}{confirm}</>
}
