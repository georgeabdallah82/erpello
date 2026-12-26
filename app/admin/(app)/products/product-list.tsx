'use client'
import { ImageOff } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'

type Row = { id: string; name: string; sku: string; status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED'; photo: string | null; prices: number[]; per: string; variants: number; categories: string[] }
export const STATUS_PILL = { ACTIVE: 'pill pill-ok', DRAFT: 'pill pill-wait', ARCHIVED: 'pill' }

export function ProductList({ rows, categories, canEdit, canLabel }: { rows: Row[]; categories: { id: string; name: string }[]; canEdit: boolean; canLabel: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [picked, setPicked] = useState<string[]>([]), [deleting, setDeleting] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const act = async (action: string, categoryId?: string) => {
    setNote(null)
    const res = await run('/api/admin/products/bulk', 'POST', { ids: picked, action, categoryId })
    setDeleting(false)
    if (!res.ok) return setNote(res.error ? { ok: false, text: res.error } : null)
    const kept: string[] = res.data.kept
    setNote({ ok: !kept.length, text: [t('products.bulk.done', { count: res.data.count }), kept.length ? t('products.bulk.kept', { names: kept.join(', ') }) : ''].join(' ').trim() })
    setPicked([]); router.refresh()
  }
  const price = (prices: number[]) => { const low = Math.min(...prices), high = Math.max(...prices); return low === high ? formatMoney(low, locale) : `${formatMoney(low, locale)} – ${formatMoney(high, locale)}` }
  return <div className="stack">
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {picked.length > 0 && <div className="row bulk" role="group" aria-label={t('products.bulk')}><strong>{t('products.bulk.count', { count: picked.length })}</strong>
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => act('ACTIVE')}>{t('products.bulk.activate')}</button>
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => act('ARCHIVED')}>{t('products.bulk.archive')}</button>
      {categories.length > 0 && <select aria-label={t('products.bulk.category')} disabled={busy} value="" onChange={e => { if (e.target.value) void act('ADD_CATEGORY', e.target.value) }}><option value="">{t('products.bulk.category')}</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      {canLabel && <Link className="btn btn-small" href={`/admin/labels?products=${picked.join(',')}`}>{t('products.bulk.labels')}</Link>}
      <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDeleting(true)}>{t('common.delete')}</button></div>}
    <div className="table-wrap"><table><thead><tr>
      {canEdit && <th className="check-cell"><input type="checkbox" aria-label={t('products.pickAll')} checked={picked.length === rows.length} onChange={e => setPicked(e.target.checked ? rows.map(r => r.id) : [])} /></th>}
      <th>{t('products.product')}</th><th>{t('common.status')}</th><th className="num">{t('products.price')}</th><th>{t('products.variants')}</th><th>{t('products.categories')}</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}>
        {canEdit && <td className="check-cell"><input type="checkbox" aria-label={t('products.pick', { name: r.name })} checked={picked.includes(r.id)} onChange={e => setPicked(p => e.target.checked ? [...p, r.id] : p.filter(x => x !== r.id))} /></td>}
        <td><div className="product-cell"><span className="thumb">{r.photo ? <img src={`/api/files/${r.photo}`} alt="" loading="lazy" /> : <ImageOff size={18} aria-hidden="true" />}</span><div><Link href={`/admin/products/${r.id}`}><bdi>{r.name}</bdi></Link><div className="muted"><span className="ltr">{r.sku}</span></div></div></div></td>
        <td><span className={STATUS_PILL[r.status]}>{t(`products.status.${r.status}`)}</span></td><td className="num"><span className="ltr">{price(r.prices)}</span>{r.per && <div className="muted">{r.per}</div>}</td><td>{r.variants || <span className="muted">{t('common.none')}</span>}</td><td>{r.categories.join(', ')}</td></tr>)}</tbody></table></div>
    {deleting && <Confirm title={t('products.delete.many', { count: picked.length })} body={t('products.delete.body')} action={t('common.delete')} busy={busy} onYes={() => act('DELETE')} onClose={() => setDeleting(false)} />}
    {confirm}
  </div>
}
