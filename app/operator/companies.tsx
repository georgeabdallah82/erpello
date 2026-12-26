'use client'
import { LogOut } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { LanguageSwitch } from '@/components/language-switch'
import { send, useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Row = { id: string; name: string; on: boolean; owner: string; people: number; canary: boolean; database: 'current' | 'behind' | 'failed'; added: string }
type Link = { kind: 'join' | 'reset'; name: string; path: string }
const EMPTY = { name: '', ownerName: '', ownerEmail: '', databaseUrl: '', canary: false }
const DATABASE_PILL = { current: 'pill pill-ok', behind: 'pill pill-wait', failed: 'pill pill-bad' }

export function Companies({ email, rows, log }: { email: string; rows: Row[]; log: { id: string; what: string; company: string; who: string; when: string }[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend('operator')
  const [adding, setAdding] = useState<typeof EMPTY | null>(null), [linking, setLinking] = useState<Row | null>(null), [turningOff, setTurningOff] = useState<Row | null>(null), [link, setLink] = useState<Link | null>(null), [error, setError] = useState('')
  const act = async (url: string, method: string, body: unknown) => {
    setError('')
    const res = await run(url, method, body)
    if (!res.ok) return setError(res.error ?? '')
    setAdding(null); setLinking(null); setTurningOff(null)
    if (res.data.path) setLink(res.data)
    router.refresh()
  }
  const text = (key: 'name' | 'ownerName' | 'ownerEmail' | 'databaseUrl', label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <div className="field"><label htmlFor={key}>{label}</label><input id={key} required value={adding![key]} onChange={e => setAdding({ ...adding!, [key]: e.target.value })} {...extra} />{hint && <small>{hint}</small>}</div>
  const problem = error && <p className="note note-bad" role="alert">{error}</p>
  const address = link && `${window.location.origin}${link.path}`
  return <>
    <header className="topbar"><img src="/brand/erpello-logo-reversed.svg" alt={t('app.name')} /><span className="areas">{t('operator.title')}</span><LanguageSwitch className="top-btn" />
      <button type="button" className="top-btn" aria-label={t('nav.signOut')} title={email} onClick={async () => { await send('/api/operator/logout', 'POST', {}, ''); window.location.assign('/operator/login') }}><LogOut size={18} aria-hidden="true" /></button></header>
    <main className="page operator">
      <div className="page-head"><div><h1>{t('operator.companies')}</h1><p>{t('operator.intro')}</p></div><button type="button" className="btn btn-main" onClick={() => { setError(''); setAdding(EMPTY) }}>{t('operator.add')}</button></div>
      {!adding && !linking && !turningOff && problem}
      {rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('operator.company')}</th><th>{t('common.status')}</th><th className="num">{t('operator.people')}</th><th>{t('operator.database')}</th><th>{t('operator.added')}</th><th aria-label={t('common.edit')} /></tr></thead><tbody>{rows.map(r => <tr key={r.id}>
        <td><strong><bdi>{r.name}</bdi></strong>{r.canary && <> <span className="pill">{t('operator.canary.short')}</span></>}<div className="muted"><span className="ltr">{r.owner}</span></div></td>
        <td><span className={r.on ? 'pill pill-ok' : 'pill'}>{t(r.on ? 'operator.on' : 'operator.off')}</span></td><td className="num">{r.people}</td><td><span className={DATABASE_PILL[r.database]}>{t(`operator.database.${r.database}`)}</span></td><td>{r.added}</td>
        <td><div className="row nowrap end">{r.on && <button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('operator.link')}: ${r.name}`} onClick={() => { setError(''); setLinking(r) }}>{t('operator.link')}</button>}
          {r.on ? <button type="button" className="btn btn-small btn-danger" disabled={busy} aria-label={`${t('operator.turnOff')}: ${r.name}`} onClick={() => { setError(''); setTurningOff(r) }}>{t('operator.turnOff')}</button> : <button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('operator.turnOn')}: ${r.name}`} onClick={() => act('/api/operator/companies', 'PATCH', { id: r.id, status: 'active' })}>{t('operator.turnOn')}</button>}</div></td></tr>)}</tbody></table></div> : <p className="card">{t('operator.empty')}</p>}
      {log.length > 0 && <section className="card"><h2>{t('operator.log')}</h2><ul className="plain-list">{log.map(l => <li key={l.id}><span>{l.what}{l.company && <>{': '}<bdi>{l.company}</bdi></>}</span><span className="muted"><span className="ltr">{l.who}</span>{' · '}{l.when}</span></li>)}</ul></section>}
    </main>
    {adding && <Dialog title={t('operator.add')} onClose={() => setAdding(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void act('/api/operator/companies', 'POST', adding) }}>
      {text('name', t('operator.name'), { dir: 'auto', maxLength: 120 })}{text('ownerName', t('operator.ownerName'), { dir: 'auto', maxLength: 120 })}{text('ownerEmail', t('operator.ownerEmail'), { type: 'email', className: 'ltr' })}
      {text('databaseUrl', t('operator.address'), { type: 'password', className: 'ltr', autoComplete: 'off' }, t('operator.address.hint'))}
      <label className="tick"><input type="checkbox" checked={adding.canary} onChange={e => setAdding({ ...adding, canary: e.target.checked })} /><span>{t('operator.canary')}<small>{t('operator.canary.hint')}</small></span></label>
      {problem}<div className="row"><button className="btn btn-main" disabled={busy}>{t(busy ? 'operator.adding' : 'operator.add')}</button><button type="button" className="btn" onClick={() => setAdding(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {linking && <Dialog title={t('operator.link')} onClose={() => setLinking(null)}><form className="stack" onSubmit={e => { e.preventDefault(); void act('/api/operator/companies/link', 'POST', { id: linking.id, email: linking.owner }) }}>
      <p>{t('operator.link.body', { name: linking.name })}</p><div className="field"><label htmlFor="link-email">{t('operator.ownerEmail')}</label><input id="link-email" type="email" className="ltr" required value={linking.owner} onChange={e => setLinking({ ...linking, owner: e.target.value })} /></div>
      {problem}<div className="row"><button className="btn btn-main" disabled={busy}>{t('operator.link.make')}</button><button type="button" className="btn" onClick={() => setLinking(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {turningOff && <Confirm title={t('operator.turnOff.title', { name: turningOff.name })} body={t('operator.turnOff.body')} action={t('operator.turnOff')} busy={busy} error={error} onYes={() => act('/api/operator/companies', 'PATCH', { id: turningOff.id, status: 'suspended' })} onClose={() => setTurningOff(null)} />}
    {link && <Dialog title={t('users.link.title', { name: link.name })} onClose={() => setLink(null)}><p>{t(link.kind === 'join' ? 'operator.link.join' : 'operator.link.reset')}</p><p className="key ltr" data-testid="link">{address}</p>
      <div className="row"><CopyButton text={address!} /><button type="button" className="btn btn-main" onClick={() => setLink(null)}>{t('common.close')}</button></div></Dialog>}
    {confirm}
  </>
}
