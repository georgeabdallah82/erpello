'use client'
import { ArrowUp, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { MAX_VALUES, type OptionList } from '@/lib/option-lists'

type Value = { key: string; name: string; code: string }
type Form = { id: string; name: string; option: string; values: Value[] }
const blank = (): Value => ({ key: crypto.randomUUID(), name: '', code: '' })
export function ListsAdmin({ rows, canEdit }: { rows: OptionList[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [form, setForm] = useState<Form | null>(null), [deleting, setDeleting] = useState<OptionList | null>(null), [error, setError] = useState(''), [fresh, setFresh] = useState('')
  const change = async (method: string, body: unknown) => { setError(''); const res = await run('/api/admin/option-lists', method, body); if (res.ok) { setForm(null); setDeleting(null); router.refresh() } else setError(res.error ?? '') }
  const open = (row?: OptionList) => { setError(''); setFresh(''); setForm(row ? { ...row, values: row.values.map(v => ({ key: v.name, name: v.name, code: v.code ?? '' })) } : { id: '', name: '', option: '', values: [blank(), blank(), blank()] }) }
  const setValue = (i: number, own: Partial<Value>) => form && setForm({ ...form, values: form.values.map((v, n) => (n === i ? { ...v, ...own } : v)) })
  const add = () => { if (!form || form.values.length >= MAX_VALUES) return; const value = blank(); setFresh(value.key); setForm({ ...form, values: [...form.values, value] }) }
  // Several at once, as copied from a sheet: one on a line, and the code after a tab if there is one.
  const paste = (e: React.ClipboardEvent, i: number) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/).filter(x => x.trim()); if (!form || lines.length < 2) return
    e.preventDefault(); const values = lines.map(line => { const [name, code] = line.split('\t'); return { ...blank(), name: name.trim(), code: (code ?? '').trim() } })
    setForm({ ...form, values: [...form.values.slice(0, i), ...values, ...form.values.slice(i + 1)].slice(0, MAX_VALUES) })
  }
  return <><div className="page-head"><div><h1>{t('page.optionLists')}</h1><p>{t('optionLists.intro')}</p></div>{canEdit && <button type="button" className="btn btn-main" onClick={() => open()}>{t('optionLists.add')}</button>}</div>
    {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('optionLists.option')}</th><th>{t('optionLists.values')}</th>{canEdit && <th aria-label={t('common.edit')} />}</tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong></td><td><bdi>{r.option}</bdi></td><td><div className="picks">{r.values.slice(0, 14).map(v => <span key={v.name}><bdi>{v.name}</bdi>{v.code && <small className="ltr">{v.code}</small>}</span>)}{r.values.length > 14 && <span>{`+${r.values.length - 14}`}</span>}</div></td>
      {canEdit && <td className="actions"><div className="row nowrap end"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button><button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${r.name}`} onClick={() => { setError(''); setDeleting(r) }}>{t('common.delete')}</button></div></td>}</tr>)}</tbody></table></div> : <p className="card">{t('optionLists.empty')}</p>}
    {form && <Dialog title={t(form.id ? 'optionLists.edit' : 'optionLists.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void change(form.id ? 'PATCH' : 'POST', form) }}>
      <div className="grid2"><div className="field"><label htmlFor="list-name">{t('optionLists.name')}</label><input id="list-name" dir="auto" required maxLength={80} placeholder={t('optionLists.name.example')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
        <div className="field"><label htmlFor="list-option">{t('optionLists.option')}</label><input id="list-option" dir="auto" required maxLength={60} placeholder={t('products.option.example')} value={form.option} onChange={e => setForm({ ...form, option: e.target.value })} /><small>{t('optionLists.option.hint')}</small></div></div>
      <div className="values"><div className="muted">{t('optionLists.values')}</div><div className="muted">{t('optionLists.code.short')}</div>{form.values.map((v, i) => <div className="value" key={v.key}>
        <input dir="auto" autoFocus={v.key === fresh} aria-label={t('optionLists.value', { n: i + 1 })} maxLength={80} value={v.name} onPaste={e => paste(e, i)} onChange={e => setValue(i, { name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (v.name.trim() && i === form.values.length - 1) add() } }} />
        <input className="ltr" aria-label={t('optionLists.code', { n: i + 1 })} maxLength={12} value={v.code} onChange={e => setValue(i, { code: e.target.value })} />
        <button type="button" className="btn btn-small btn-quiet" disabled={!i} aria-label={t('optionLists.value.up', { n: i + 1 })} onClick={() => { const values = [...form.values]; [values[i - 1], values[i]] = [values[i], values[i - 1]]; setForm({ ...form, values }) }}><ArrowUp size={16} aria-hidden="true" /></button>
        <button type="button" className="btn btn-small btn-danger" aria-label={t('optionLists.value.remove', { n: i + 1 })} onClick={() => setForm({ ...form, values: form.values.filter(x => x.key !== v.key) })}><X size={16} aria-hidden="true" /></button></div>)}</div>
      <small className="muted">{t('optionLists.code.hint')}</small>
      {form.values.length < MAX_VALUES && <div className="row"><button type="button" className="btn" onClick={add}>{t('optionLists.value.add')}</button></div>}
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {deleting && <Confirm title={t('optionLists.delete', { name: deleting.name })} body={t('optionLists.delete.body')} action={t('common.delete')} busy={busy} error={error} onYes={() => change('DELETE', { id: deleting.id })} onClose={() => setDeleting(null)} />}
    {confirm}
  </>
}
