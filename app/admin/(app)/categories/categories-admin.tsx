'use client'
import { CornerDownRight, Plus } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { CATEGORY_DEPTH, above, below, type Category } from '@/lib/category-tree'
import { useI18n } from '@/lib/i18n/client'

type Row = Category & { description: string; products: number }
export function CategoriesAdmin({ rows, canEdit }: { rows: Row[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/categories', method, body); if (res.ok) { setEditing(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const open = (row: Row) => { setError(''); setEditing(row) }
  const blank = (parentId: string | null): Row => ({ id: '', name: '', description: '', parentId, path: '', depth: 0, products: 0 })
  // Where it can go: not in itself, and no deeper than allowed with all that is inside it.
  const places = (row: Row) => { const under = row.id ? below(rows, row.id) : [], tall = 1 + Math.max(0, ...under.map(u => above(rows, u).indexOf(row.id) + 1)); return rows.filter(r => r.id !== row.id && !under.includes(r.id) && r.depth + 1 + tall <= CATEGORY_DEPTH) }
  return <><div className="page-head"><div><h1>{t('products.categories')}</h1><p>{t('categories.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => open(blank(null))}>{t('categories.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('products.description')}</th><th className="num">{t('products.title')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><div className="inside" style={{ paddingInlineStart: r.depth * 26 }}>{r.depth > 0 && <CornerDownRight className="flip" size={15} aria-hidden="true" />}<strong><bdi>{r.name}</bdi></strong></div></td><td>{r.description}</td><td className="num"><Link href={`/admin/products?category=${r.id}`} aria-label={`${r.name}: ${t('products.title')} ${r.products}`}>{r.products}</Link></td>
      {canEdit && <td className="actions"><div className="row nowrap end">{r.depth + 1 < CATEGORY_DEPTH && <button type="button" className="btn btn-small btn-quiet" aria-label={t('categories.add.in', { name: r.name })} title={t('categories.add.in', { name: r.name })} onClick={() => open(blank(r.id))}><Plus size={16} aria-hidden="true" /></button>}<button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('categories.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'categories.edit' : 'categories.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', { ...editing, parentId: editing.parentId ?? '' }) }}>
      <div className="field"><label htmlFor="category-name">{t('common.name')}</label><input id="category-name" dir="auto" required maxLength={120} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
      {(rows.length > 0 || editing.parentId) && <div className="field"><label htmlFor="category-parent">{t('categories.inside')}</label><select id="category-parent" value={editing.parentId ?? ''} onChange={e => setEditing({ ...editing, parentId: e.target.value || null })}><option value="">{t('categories.inside.none')}</option>{places(editing).map(c => <option key={c.id} value={c.id}>{c.path}</option>)}</select>{editing.parentId && <small>{t('categories.inside.hint')}</small>}</div>}
      <div className="field"><label htmlFor="category-description">{t('products.description')}</label><textarea id="category-description" dir="auto" maxLength={1000} value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('categories.delete', { name: deleting.name })} body={[t('categories.delete.body', { count: deleting.products }), rows.some(r => r.parentId === deleting.id) ? t('categories.delete.inside') : ''].join(' ').trim()} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
