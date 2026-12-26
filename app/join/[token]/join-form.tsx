'use client'
import Link from 'next/link'
import { useState } from 'react'
import { send } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export function JoinForm({ area = 'admin', token, email, choosing, submit }: { area?: 'admin' | 'operator'; token: string; email: string; choosing: boolean; submit: string }) {
  const { t } = useI18n()
  const [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false)
  if (done) return <><p className="note note-ok" role="status">{t('join.done')}</p><Link className="btn btn-main" href={`/${area}/login`}>{t('join.toLogin')}</Link></>
  return <form onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError('')
    const res = await send(`/api/${area}/join`, 'POST', { token, password }, t('error.network'))
    setBusy(false)
    if (res.ok) setDone(true); else setError(res.error!)
  }}>
    <input type="hidden" autoComplete="username" value={email} readOnly />
    <div className="field"><label htmlFor="password">{t(choosing ? 'password.new' : 'login.password')}</label><input id="password" className="ltr" type="password" autoComplete={choosing ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} required maxLength={128} />{choosing && <small>{t('password.rule')}</small>}</div>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <button className="btn btn-main" disabled={busy}>{submit}</button>
  </form>
}
