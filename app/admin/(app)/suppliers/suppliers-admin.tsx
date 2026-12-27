'use client'
import Link from 'next/link'
import { Filters } from '@/components/filters'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { LANGUAGE_NAMES, LOCALES, type Locale, type MessageKey } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; type: string; contact: string; phone: string; email: string; address: string; vatNumber: string; vatPercent: number | null; paymentDays: number | null; language: Locale; notes: string; active: boolean; products: number; open: number }
const EMPTY: Row = { id: '', name: '', type: '', contact: '', phone: '', email: '', address: '', vatNumber: '', vatPercent: 0, paymentDays: 0, language: 'en', notes: '', active: true, products: 0, open: 0 }
export function SuppliersAdmin({ rows, canEdit, canOwe, searched, types, type }: { rows: Row[]; canEdit: boolean; canOwe: boolean; searched: string; types: string[]; type: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [editing, setEditing] = useState<Row | null>(null), [deleting, setDeleting] = useState<Row | null>(null), [error, setError] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/suppliers', method, body); if (res.ok) { setEditing(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const open = (row: Row) => { setError(''); setEditing(row) }
  const field = (key: 'name' | 'type' | 'contact' | 'phone' | 'email' | 'address' | 'vatNumber' | 'notes', label: MessageKey, max: number, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: MessageKey) => <div className="field"><label htmlFor={`supplier-${key}`}>{t(label)}</label><input id={`supplier-${key}`} dir="auto" maxLength={max} value={editing![key]} onChange={e => setEditing({ ...editing!, [key]: e.target.value })} {...extra} />{hint && <small>{t(hint)}</small>}</div>
  return <><div className="page-head"><div><h1>{t('page.suppliers')}</h1><p>{t('suppliers.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => open({ ...EMPTY, language: locale })}>{t('suppliers.add')}</button>}</div>
    <section className="list">{(rows.length > 0 || searched || type) && <Filters action="/admin/suppliers"><div className="field"><label htmlFor="q">{t('common.search')}</label><input id="q" name="q" type="search" dir="auto" defaultValue={searched} placeholder={t('suppliers.search.hint')} /></div>{types.length > 0 && <div className="field"><label htmlFor="type">{t('suppliers.type')}</label><select id="type" name="type" defaultValue={type}><option value="">{t('common.all')}</option>{types.map(x => <option key={x} value={x}>{x}</option>)}</select></div>}<button className="btn">{t('common.search')}</button></Filters>}
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('company.contact')}</th><th className="num">{t('page.products')}</th><th className="num">{t('suppliers.open')}</th><th>{t('common.status')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><Link href={`/admin/suppliers/${r.id}`}><strong><bdi>{r.name}</bdi></strong></Link>{r.type && <div><bdi>{r.type}</bdi></div>}{r.notes && <div className="muted"><bdi>{r.notes}</bdi></div>}</td>
      <td><bdi>{r.contact}</bdi>{r.phone && <div><span className="ltr">{r.phone}</span></div>}{r.email && <div><span className="ltr">{r.email}</span></div>}</td><td className="num">{r.products}</td><td className="num">{r.open}</td>
      <td><span className={r.active ? 'pill pill-ok' : 'pill'}>{t(r.active ? 'locations.on' : 'locations.offState')}</span></td>
      <td className="actions"><div className="row end"><Link className="btn btn-small" aria-label={`${t('asks.short')}: ${r.name}`} href={`/admin/suppliers/${r.id}`}>{t('asks.short')}</Link><Link className="btn btn-small" aria-label={`${t('suppliers.orders')}: ${r.name}`} href={`/admin/purchase-orders?supplier=${r.id}`}>{t('suppliers.orders')}</Link>{canOwe && <Link className="btn btn-small" aria-label={`${t('statement.title')}: ${r.name}`} href={`/admin/payables/${r.id}`}>{t('statement.title')}</Link>}{canEdit && <><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></>}</div></td></tr>)}</tbody></table></div> : <p className="card">{t(searched || type ? 'suppliers.none' : 'suppliers.empty')}</p>}</section>
    {editing && <Dialog title={t(editing.id ? 'suppliers.edit' : 'suppliers.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(editing.id ? 'PATCH' : 'POST', editing) }}>
      {field('name', 'common.name', 160, { required: true })}{editing.id && editing.products > 0 && <p className="muted">{t('suppliers.rename')}</p>}
      <datalist id="supplier-types">{types.map(x => <option key={x} value={x} />)}</datalist>
      <div className="grid2">{field('type', 'suppliers.type', 60, { list: 'supplier-types' }, 'suppliers.type.hint')}{field('contact', 'suppliers.contact', 120)}{field('phone', 'suppliers.phone', 40, { type: 'tel', dir: 'ltr' }, 'suppliers.phone.hint')}{field('email', 'common.email', 200, { type: 'email', dir: 'ltr' })}
        <div className="field"><label htmlFor="supplier-language">{t('suppliers.language')}</label><select id="supplier-language" value={editing.language} onChange={e => setEditing({ ...editing, language: e.target.value as Locale })}>{LOCALES.map(l => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}</select></div>
        <div className="field"><label htmlFor="supplier-vat">{t('suppliers.vat')}</label><NumInput id="supplier-vat" decimals value={editing.vatPercent} onValue={vatPercent => setEditing({ ...editing, vatPercent })} /><small>{t('suppliers.vat.hint')}</small></div>
        <div className="field"><label htmlFor="supplier-days">{t('suppliers.days')}</label><NumInput id="supplier-days" value={editing.paymentDays} onValue={paymentDays => setEditing({ ...editing, paymentDays })} /><small>{t('suppliers.days.hint')}</small></div></div>
      {field('address', 'company.address', 300)}{field('vatNumber', 'company.vatNumber', 60, { dir: 'ltr' })}{field('notes', 'suppliers.notes', 500)}
      {editing.id && <label className="tick"><input type="checkbox" checked={editing.active} onChange={e => setEditing({ ...editing, active: e.target.checked })} /><span>{t('locations.on')}<small>{t('suppliers.on.hint')}</small></span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('locations.delete', { name: deleting.name })} body={t('suppliers.delete.body')} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
