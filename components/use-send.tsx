'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n/client'
import { Dialog } from '@/components/dialog'

// Which company this page shows, so the server can refuse when another one was opened since (lib/auth.ts).
export const shownCompany = (): Record<string, string> => { const id = document.querySelector<HTMLElement>('[data-company]')?.dataset.company; return id ? { 'x-erpello-shown': id } : {} }

type Answer = { ok: boolean; status: number; data: any; error?: string; code?: string }
export async function send(url: string, method: string, body: unknown, networkError: string): Promise<Answer> {
  try {
    const raw = body instanceof Blob
    const res = await fetch(url, { method, headers: { ...shownCompany(), ...(raw ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    return { ok: res.ok, status: res.status, data, error: res.ok ? undefined : data.error || networkError, code: data.code }
  } catch { return { ok: false, status: 0, data: {}, error: networkError } }
}

// Sends a change. When the server wants the person to confirm it is them, it asks and then sends the same change
// again. Render `confirm` once on the page that uses this.
// `area`: whose sign-in this is, a company's people or whoever runs Erpello.
export function useSend(area: 'admin' | 'operator' = 'admin') {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const settle = useRef<((yes: boolean) => void) | null>(null)
  const run = useCallback(async (url: string, method: string, body?: unknown): Promise<Answer> => {
    setBusy(true)
    try {
      const first = await send(url, method, body, t('error.network'))
      if (first.code === 'SIGN_IN') window.location.assign(`/${area}`)
      if (first.code !== 'REAUTH_REQUIRED') return first
      const yes = await new Promise<boolean>(resolve => { settle.current = resolve; setAsking(true) })
      setAsking(false)
      return yes ? await send(url, method, body, t('error.network')) : { ...first, error: undefined, code: 'CANCELLED' }
    } finally { setBusy(false) }
  }, [t, area])
  useEffect(() => () => settle.current?.(false), [])
  return { run, busy, confirm: asking ? <Reauth area={area} onDone={yes => settle.current?.(yes)} /> : null }
}

function Reauth({ area, onDone }: { area: string; onDone: (yes: boolean) => void }) {
  const { t } = useI18n()
  const [answer, setAnswer] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return <Dialog title={t('reauth.title')} onClose={() => onDone(false)}>
    <form className="stack" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError('')
      const res = await send(`/api/${area}/reauth`, 'POST', { answer }, t('error.network'))
      setBusy(false)
      if (res.ok) onDone(true); else setError(res.error!)
    }}>
      <p>{t('reauth.body')}</p>
      <div className="field"><label htmlFor="reauth">{t('reauth.label')}</label><input id="reauth" type="password" autoComplete="current-password" value={answer} onChange={e => setAnswer(e.target.value)} required /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row"><button className="btn btn-main" type="submit" disabled={busy}>{t('common.continue')}</button><button className="btn" type="button" onClick={() => onDone(false)}>{t('common.cancel')}</button></div>
    </form>
  </Dialog>
}
