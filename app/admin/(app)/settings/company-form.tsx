'use client'
import type { CompanyProfile } from '@prisma/client'
import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { LANGUAGE_NAMES, LOCALES } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

type Profile = Omit<CompanyProfile, 'updatedAt'>
export function CompanyForm({ profile, countries, timeZones, canEdit }: { profile: Profile; countries: { code: string; name: string }[]; timeZones: string[]; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [form, setForm] = useState(profile), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const done = (res: { ok: boolean; error?: string }) => { if (res.ok) router.refresh(); setNote(res.ok ? { ok: true, text: t('common.saved') } : res.error ? { ok: false, text: res.error } : null) }
  const input = (key: 'name' | 'nameAr' | 'legalName' | 'vatNumber' | 'phone' | 'email', label: Parameters<typeof t>[0], extra: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <div className="field"><label htmlFor={key}>{t(label)}</label><input id={key} value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value })} disabled={!canEdit} {...extra} /></div>
  const area = (key: 'address' | 'addressAr', label: Parameters<typeof t>[0], dir: string) =>
    <div className="field"><label htmlFor={key}>{t(label)}</label><textarea id={key} dir={dir} maxLength={400} value={form[key] ?? ''} onChange={e => setForm({ ...form, [key]: e.target.value })} disabled={!canEdit} /></div>

  return <form className="stack" onSubmit={async e => { e.preventDefault(); setNote(null); done(await run('/api/admin/company', 'PATCH', form)) }}>
    {!canEdit && <p className="note">{t('company.readOnly')}</p>}
    <section className="card"><h2>{t('company.identity')}</h2>
      <div className="grid2">{input('name', 'company.name', { required: true, maxLength: 120 })}{input('nameAr', 'company.nameAr', { dir: 'rtl', lang: 'ar', maxLength: 120 })}{input('legalName', 'company.legalName', { maxLength: 160 })}{input('vatNumber', 'company.vatNumber', { className: 'ltr', maxLength: 40 })}</div>
      <div className="stack"><strong>{t('company.logo')}</strong><div className="row">
        <div className="logo-box">{profile.logoFile ? <img src={`/api/files/${profile.logoFile}`} alt={t('company.logo')} /> : <span className="muted">{t('common.none')}</span>}</div>
        {canEdit && <><button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>{t(profile.logoFile ? 'company.logo.replace' : 'company.logo.upload')}</button>
          {profile.logoFile && <button type="button" className="btn btn-danger" disabled={busy} onClick={async () => done(await run('/api/admin/company/logo', 'DELETE'))}>{t('company.logo.remove')}</button>}
          <input ref={file} type="file" hidden aria-label={t('company.logo.upload')} accept="image/png,image/jpeg,image/webp" onChange={async e => {
            const picked = e.target.files?.[0]; e.target.value = ''
            if (!picked) return
            if (picked.size > 1048576) return setNote({ ok: false, text: t('company.logo.size') })
            done(await run('/api/admin/company/logo', 'POST', picked))
          }} /></>}
      </div><small className="muted">{t('company.logo.hint')}</small></div>
    </section>
    <section className="card"><h2>{t('company.contact')}</h2><div className="grid2">{input('phone', 'common.phone', { type: 'tel', className: 'ltr', maxLength: 40 })}{input('email', 'common.email', { type: 'email', className: 'ltr' })}{area('address', 'company.address', 'auto')}{area('addressAr', 'company.addressAr', 'rtl')}</div></section>
    <section className="card"><h2>{t('company.vat')}</h2><p className="muted">{t('company.vat.body')}</p><div className="grid2">
      <div className="field"><label htmlFor="vat-rate">{t('company.vat.rate')}</label><NumInput id="vat-rate" decimals empty={0} value={form.vatBps / 100} disabled={!canEdit} onValue={n => setForm({ ...form, vatBps: Math.round((n ?? 0) * 100) })} /><small>{t('company.vat.rate.hint')}</small></div>
      <div className="field"><label htmlFor="vat-prices">{t('company.vat.prices')}</label><select id="vat-prices" value={form.pricesWithVat ? 'with' : 'plus'} disabled={!canEdit} onChange={e => setForm({ ...form, pricesWithVat: e.target.value === 'with' })}><option value="with">{t('company.vat.with')}</option><option value="plus">{t('company.vat.plus')}</option></select></div></div>
      <div className="field"><label htmlFor="invoice-note">{t('company.invoiceNote')}</label><textarea id="invoice-note" dir="auto" maxLength={400} value={form.invoiceNote ?? ''} disabled={!canEdit} onChange={e => setForm({ ...form, invoiceNote: e.target.value })} /><small>{t('company.invoiceNote.hint')}</small></div></section>
    <section className="card"><h2>{t('company.region')}</h2><div className="grid2">
      <div className="field"><label htmlFor="country">{t('company.country')}</label><select id="country" value={form.country} disabled={!canEdit} onChange={e => setForm({ ...form, country: e.target.value })}>{countries.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></div>
      <div className="field"><label htmlFor="timeZone">{t('company.timeZone')}</label><select id="timeZone" value={form.timeZone} disabled={!canEdit} onChange={e => setForm({ ...form, timeZone: e.target.value })}>{timeZones.map(z => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</select><small>{t('company.timeZone.hint')}</small></div>
      <div className="field"><label htmlFor="language">{t('company.language')}</label><select id="language" value={form.language} disabled={!canEdit} onChange={e => setForm({ ...form, language: e.target.value })}>{LOCALES.map(l => <option key={l} value={l}>{LANGUAGE_NAMES[l]}</option>)}</select></div>
      <div className="field"><label htmlFor="currency">{t('company.currency')}</label><input id="currency" className="ltr" value={form.currency} disabled readOnly /><small>{t('company.currency.hint')}</small></div>
    </div></section>
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {canEdit && <div className="row"><button className="btn btn-main" disabled={busy}>{t(busy ? 'common.saving' : 'common.save')}</button></div>}
    {confirm}
  </form>
}
