'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; description: string; products: number }
export function CategoriesAdmin({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/categories', method, body); if (res.ok) { setEditing(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const open = (row: Row) => { setError(''); setEditing(row) }
  return <><div className="page-head"><div><h1>{t('products.categories')}</h1><p>{t('categories.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => open({ id: '', name: '', description: '', products: 0 })}>{t('categories.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('products.description')}</th><th className="num">{t('products.title')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong></td><td>{r.description}</td><td className="num"><Link href={`/admin/products?category=${r.id}`} aria-label={`${r.name}: ${t('products.title')} ${r.products}`}>{r.products}</Link></td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('categories.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'categories.edit' : 'categories.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', editing) }}>
      <div className="field"><label htmlFor="category-name">{t('common.name')}</label><input id="category-name" dir="auto" required maxLength={120} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="category-description">{t('products.description')}</label><textarea id="category-description" dir="auto" maxLength={1000} value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('categories.delete', { name: deleting.name })} body={t('categories.delete.body', { count: deleting.products })} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
