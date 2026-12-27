'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Now = { merchantId: string; merchantName: string; active: boolean; hasPassword: boolean; hasSecret: boolean }
export function GatewayForm({ now, notify, canEdit }: { now: Now; notify: string; canEdit: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState({ merchantId: now.merchantId, merchantName: now.merchantName, password: '', secret: '', active: now.active }), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])
  const set = (next: object) => { setNote(null); setForm(f => ({ ...f, ...next })) }, kept = now.hasPassword && form.merchantId === now.merchantId
  const save = async (e: React.FormEvent) => { e.preventDefault(); setNote(null); const res = await run('/api/admin/online-payment', 'PATCH', form); if (res.ok) { setForm(f => ({ ...f, password: '', secret: '' })); router.refresh() } setNote(res.ok ? { ok: true, text: t('common.saved') } : res.error ? { ok: false, text: res.error } : null) }
  return <form className="stack" onSubmit={save}>{!canEdit && <p className="note">{t('company.readOnly')}</p>}
    <section className="card"><h2>{t('gateway.account')}</h2><p className="muted">{t('gateway.account.body')}</p><div className="grid2">
      <div className="field"><label htmlFor="gw-id">{t('gateway.merchantId')}</label><input id="gw-id" className="ltr" required maxLength={40} autoComplete="off" disabled={!canEdit} value={form.merchantId} onChange={e => set({ merchantId: e.target.value.trim() })} /></div>
      <div className="field"><label htmlFor="gw-name">{t('gateway.merchantName')}</label><input id="gw-name" dir="auto" required maxLength={40} disabled={!canEdit} value={form.merchantName} onChange={e => set({ merchantName: e.target.value })} /><small>{t('gateway.merchantName.hint')}</small></div>
      <div className="field"><label htmlFor="gw-password">{t('gateway.password')}</label><input id="gw-password" className="ltr" type="password" autoComplete="new-password" required={!kept} disabled={!canEdit} value={form.password} onChange={e => set({ password: e.target.value })} /><small>{t(kept ? 'gateway.kept' : 'gateway.password.hint')}</small></div></div>
      <label className="tick"><input type="checkbox" disabled={!canEdit} checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('gateway.active')}<small>{t('gateway.active.hint')}</small></span></label></section>
    {canEdit && <section className="card"><h2>{t('gateway.notify')}</h2><p className="muted">{t('gateway.notify.body')}</p>
      <div className="field"><label htmlFor="gw-notify">{t('gateway.notify.address')}</label><input id="gw-notify" className="ltr" readOnly value={origin + notify} onFocus={e => e.target.select()} /></div><div className="row"><CopyButton text={origin + notify} /></div>
      <div className="field"><label htmlFor="gw-secret">{t('gateway.secret')}</label><input id="gw-secret" className="ltr" type="password" autoComplete="new-password" value={form.secret} onChange={e => set({ secret: e.target.value })} /><small>{t(now.hasSecret && form.merchantId === now.merchantId ? 'gateway.kept' : 'gateway.secret.hint')}</small></div></section>}
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}{canEdit && <div className="row"><button className="btn btn-main" disabled={busy}>{t(busy ? 'common.saving' : 'common.save')}</button></div>}{confirm}</form>
}
