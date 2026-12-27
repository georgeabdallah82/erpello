'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { SellerField } from '@/components/seller'
import { useSend } from '@/components/use-send'
import { LANGUAGE_NAMES, LOCALES, type Locale, type MessageKey } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

export type CustomerFields = { id: string; code: string; name: string; contact: string; phone: string; email: string; vatNumber: string; language: Locale; notes: string; active: boolean; priceListId: string; salespersonId: string; groups: string[] }
export type Choices = { groups: string[]; lists: { id: string; name: string }[]; people: { id: string; name: string }[]; canGroup: boolean; canList: boolean }
export const newCustomer = (language: Locale): CustomerFields => ({ id: '', code: '', name: '', contact: '', phone: '', email: '', vatNumber: '', language, notes: '', active: true, priceListId: '', salespersonId: '', groups: [] })
export function CustomerForm({ start, choices, onClose }: { start: CustomerFields; choices: Choices; onClose: () => void }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState(start), [fresh, setFresh] = useState(''), [error, setError] = useState(''), [twin, setTwin] = useState(false)
  const set = (more: Partial<CustomerFields>) => setForm({ ...form, ...more }), known = [...new Set([...choices.groups, ...form.groups])]
  const save = async (anyway: boolean) => {
    setError(''); setTwin(false)
    const groups = [...form.groups, ...fresh.split(/[,\u060C]/).map(g => g.trim()).filter(Boolean)], res = await run('/api/admin/customers', form.id ? 'PATCH' : 'POST', { ...form, groups, anyway })
    if (!res.ok) { setTwin(res.code === 'SAME'); return setError(res.error ?? '') }
    onClose(); if (form.id) router.refresh(); else router.push(`/admin/customers/${res.data.id}`)
  }
  const field = (key: 'code' | 'name' | 'contact' | 'phone' | 'email' | 'vatNumber', label: MessageKey, max: number, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: MessageKey) => <div className="field"><label htmlFor={`customer-${key}`}>{t(label)}</label><input id={`customer-${key}`} dir="auto" maxLength={max} value={form[key]} onChange={e => set({ [key]: e.target.value })} {...extra} />{hint && <small>{t(hint)}</small>}</div>
  return <Dialog title={t(form.id ? 'customers.edit' : 'customers.add')} onClose={onClose}><form className="stack" onSubmit={e => { e.preventDefault(); void save(false) }}>
    {field('name', 'common.name', 160, { required: true }, 'customers.name.hint')}
    <div className="grid2">{field('phone', 'common.phone', 40, { type: 'tel', dir: 'ltr' }, 'suppliers.phone.hint')}{field('contact', 'customers.contact', 120)}{field('email', 'common.email', 200, { type: 'email', dir: 'ltr' })}{field('vatNumber', 'company.vatNumber', 60, { dir: 'ltr' })}
      {field('code', 'customers.code', 30, { dir: 'ltr' }, 'customers.code.hint')}<div className="field"><label htmlFor="customer-language">{t('customers.language')}</label><select id="customer-language" value={form.language} onChange={e => set({ language: e.target.value as Locale })}>{LOCALES.map(l => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}</select><small>{t('customers.language.hint')}</small></div></div>
    {choices.canList && choices.lists.length > 0 && <div className="field"><label htmlFor="customer-list">{t('customers.list')}</label><select id="customer-list" value={form.priceListId} onChange={e => set({ priceListId: e.target.value })}><option value="">{t('customers.list.none')}</option>{choices.lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}
    <SellerField id="customer-seller" people={choices.people} value={form.salespersonId} onPick={salespersonId => set({ salespersonId })} />
    {choices.canGroup && <fieldset className="stack"><legend>{t('customers.groups')}</legend>{known.length > 0 && <div className="row">{known.map(g => <label key={g} className="tick"><input type="checkbox" checked={form.groups.includes(g)} onChange={e => set({ groups: e.target.checked ? [...form.groups, g] : form.groups.filter(x => x !== g) })} /><span><bdi>{g}</bdi></span></label>)}</div>}
      <div className="field"><label htmlFor="customer-group">{t('customers.group.new')}</label><input id="customer-group" dir="auto" maxLength={200} value={fresh} onChange={e => setFresh(e.target.value)} /><small>{t('customers.group.hint')}</small></div></fieldset>}
    <div className="field"><label htmlFor="customer-notes">{t('suppliers.notes')}</label><textarea id="customer-notes" dir="auto" rows={2} maxLength={1000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></div>
    {form.id && <label className="tick"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('locations.on')}<small>{t('customers.on.hint')}</small></span></label>}
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row">{twin ? <button type="button" className="btn btn-main" disabled={busy} onClick={() => void save(true)}>{t('customers.anyway')}</button> : <button className="btn btn-main" disabled={busy}>{t('common.save')}</button>}<button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button></div></form>{confirm}</Dialog>
}
