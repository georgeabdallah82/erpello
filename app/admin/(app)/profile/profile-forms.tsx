'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { BackupCodes } from '@/components/backup-codes'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import type { MessageKey } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'

export function ProfileForms({ name, email, phone, backupLeft }: { name: string; email: string; phone: string; backupLeft: number }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [me, setMe] = useState({ name, phone }), [pass, setPass] = useState({ current: '', password: '' }), [codes, setCodes] = useState<string[] | null>(null)
  const [note, setNote] = useState<{ at: string; ok: boolean; text: string } | null>(null)
  async function save(at: string, url: string, method: string, body: unknown, done: MessageKey) {
    setNote(null)
    const res = await run(url, method, body)
    if (res.ok) { setNote({ at, ok: true, text: t(done) }); router.refresh() } else if (res.error) setNote({ at, ok: false, text: res.error })
    return res
  }
  const said = (at: string) => note?.at === at && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>
  return <>
    <form className="card" onSubmit={e => { e.preventDefault(); void save('me', '/api/admin/profile', 'PATCH', me, 'common.saved') }}><h2>{t('profile.details')}</h2>
      <div className="grid2"><div className="field"><label htmlFor="name">{t('common.name')}</label><input id="name" value={me.name} onChange={e => setMe({ ...me, name: e.target.value })} required maxLength={120} /></div>
        <div className="field"><label htmlFor="phone">{t('common.phone')}</label><input id="phone" className="ltr" type="tel" value={me.phone} onChange={e => setMe({ ...me, phone: e.target.value })} maxLength={40} /></div>
        <div className="field"><label htmlFor="email">{t('common.email')}</label><input id="email" className="ltr" value={email} disabled readOnly /><small>{t('profile.emailNote')}</small></div></div>
      {said('me')}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button></div></form>
    <form className="card" onSubmit={async e => { e.preventDefault(); if ((await save('pass', '/api/admin/password', 'POST', pass, 'profile.password.done')).ok) setPass({ current: '', password: '' }) }}><h2>{t('profile.password')}</h2><p className="muted">{t('profile.password.note')}</p>
      <div className="grid2"><div className="field"><label htmlFor="current">{t('password.current')}</label><input id="current" className="ltr" type="password" autoComplete="current-password" value={pass.current} onChange={e => setPass({ ...pass, current: e.target.value })} required maxLength={128} /></div>
        <div className="field"><label htmlFor="new">{t('password.new')}</label><input id="new" className="ltr" type="password" autoComplete="new-password" value={pass.password} onChange={e => setPass({ ...pass, password: e.target.value })} required maxLength={128} /><small>{t('password.rule')}</small></div></div>
      {said('pass')}<div className="row"><button className="btn" disabled={busy}>{t('profile.password')}</button></div></form>
    <section className="card"><h2>{t('profile.backup')}</h2><p className="muted">{t('profile.backup.left', { count: backupLeft })}</p>{said('codes')}
      <div className="row"><button type="button" className="btn" disabled={busy} onClick={async () => { const res = await save('codes', '/api/admin/backup-codes', 'POST', {}, 'common.saved'); if (res.ok) setCodes(res.data.backupCodes) }}>{t('profile.backup.new')}</button></div></section>
    {codes && <Dialog title={t('login.backup.title')} onClose={() => setCodes(null)}><BackupCodes codes={codes} /><button type="button" className="btn btn-main" onClick={() => setCodes(null)}>{t('login.backup.done')}</button></Dialog>}
    {confirm}
  </>
}
