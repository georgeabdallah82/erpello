'use client'
import qrcode from 'qrcode-generator'
import { useMemo, useState } from 'react'
import { BackupCodes } from '@/components/backup-codes'
import { send } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Company = { id: string; name: string }
// Also the operator's sign-in (/operator/login), which never has a company to choose.
export function LoginForm({ area = 'admin' }: { area?: 'admin' | 'operator' }) {
  const { t } = useI18n()
  const [step, setStep] = useState<'password' | 'code' | 'enroll' | 'backup' | 'choose'>('password')
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState('')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [backup, setBackup] = useState<string[]>([]), [companies, setCompanies] = useState<Company[]>([])
  const enter = () => window.location.assign(`/${area}`)

  async function ask(url: string, body: unknown) {
    setBusy(true); setError('')
    const res = await send(url, 'POST', body, t('error.network'))
    setBusy(false)
    if (res.ok) return res.data
    if (res.code === 'RESTART') { setStep('password'); setPassword('') }
    setError(res.error!); setCode('')
    return null
  }
  // Signed in, or a company to pick first.
  const next = (data: { choose?: Company[] }) => { if (data.choose) { setCompanies(data.choose); setStep('choose') } else enter() }

  async function onPassword() {
    const data = await ask(`/api/${area}/login`, { email, password })
    if (!data) return
    setPassword('')
    if (data.next === 'code') return setStep('code')
    const made = await ask(`/api/${area}/login/enroll`, { start: true })
    if (made) { setSetup(made); setStep('enroll') }
  }
  async function onCode() { const data = await ask(`/api/${area}/login/code`, { code }); if (data) next(data) }
  async function onEnroll() {
    const data = await ask(`/api/${area}/login/enroll`, { code })
    if (data) { setBackup(data.backupCodes); setCompanies(data.choose ?? []); setStep('backup') }
  }

  const problem = error && <p className="note note-bad" role="alert">{error}</p>
  const codeField = <div className="field"><label htmlFor="code">{t('login.code.label')}</label><input id="code" className="ltr" inputMode={step === 'enroll' ? 'numeric' : 'text'} autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} required maxLength={12} /></div>
  const again = <button type="button" className="btn btn-quiet" onClick={() => { setStep('password'); setError('') }}>{t('login.back')}</button>
  const form = (submit: () => void, children: React.ReactNode) => <form onSubmit={e => { e.preventDefault(); submit() }}>{children}</form>

  return <div className="door-card">
    {step === 'password' && <><h1>{t(area === 'operator' ? 'operator.login' : 'login.title')}</h1>{form(onPassword, <>
      <div className="field"><label htmlFor="email">{t('common.email')}</label><input id="email" className="ltr" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></div>
      <div className="field"><label htmlFor="password">{t('login.password')}</label><input id="password" className="ltr" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required maxLength={128} /></div>
      {problem}<button className="btn btn-main" disabled={busy}>{t('login.submit')}</button><p className="muted">{t(area === 'operator' ? 'operator.forgot' : 'login.forgot')}</p></>)}</>}
    {step === 'code' && <><h1>{t('login.code.title')}</h1><p>{t('login.code.body')}</p>{form(onCode, <>{codeField}{problem}<button className="btn btn-main" disabled={busy}>{t('common.continue')}</button>{again}</>)}</>}
    {step === 'enroll' && setup && <><h1>{t('login.enroll.title')}</h1><p>{t('login.enroll.body')}</p><Qr text={setup.uri} label={t('login.enroll.qr')} /><p>{t('login.enroll.key')}</p><p className="key ltr" data-testid="totp-key">{setup.secret}</p>
      {form(onEnroll, <>{codeField}{problem}<button className="btn btn-main" disabled={busy}>{t('login.enroll.submit')}</button></>)}</>}
    {step === 'backup' && <><h1>{t('login.backup.title')}</h1><BackupCodes codes={backup} /><button type="button" className="btn btn-main" onClick={() => next({ choose: companies.length ? companies : undefined })}>{t('login.backup.done')}</button></>}
    {step === 'choose' && <><h1>{t('login.choose.title')}</h1>{problem}{companies.map(c => <button type="button" key={c.id} className="btn" disabled={busy} onClick={async () => { if (await ask(`/api/${area}/login/company`, { id: c.id })) enter() }}>{c.name}</button>)}</>}
  </div>
}

function Qr({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, 'M'); qr.addData(text); qr.make()
    const n = qr.getModuleCount(); let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 2} ${y + 2}h1v1h-1z`
    return { path: d, size: n + 4 }
  }, [text])
  return <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#1D1D22" /></svg>
}
