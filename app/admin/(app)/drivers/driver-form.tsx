'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Driver = { id: string; name: string; phone: string; active: boolean }
export function DriverForm({ driver }: { driver?: Driver }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<Omit<Driver, 'id'> | null>(null), [error, setError] = useState(''), title = t(driver ? 'drivers.edit' : 'drivers.add')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/drivers${driver ? `/${driver.id}` : ''}`, driver ? 'PATCH' : 'POST', form); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={driver ? 'btn btn-small' : 'btn btn-main'} aria-label={driver ? `${t('common.edit')}: ${driver.name}` : undefined} onClick={() => { setError(''); setForm(driver ? { name: driver.name, phone: driver.phone, active: driver.active } : { name: '', phone: '', active: true }) }}>{t(driver ? 'common.edit' : 'drivers.add')}</button>
    {form && <Dialog title={title} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="field"><label htmlFor="driver-name">{t('common.name')}</label><input id="driver-name" dir="auto" required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div><div className="field"><label htmlFor="driver-phone">{t('common.phone')}</label><input id="driver-phone" type="tel" dir="ltr" maxLength={40} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
      {driver && <label className="tick"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /><span>{t('drivers.active')}</span></label>}{error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
