'use client'
import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export type Manager = { id: string; name: string }
type Sent = Awaited<ReturnType<ReturnType<typeof useSend>['run']>>
// Sends a change made at the till. When it needs a manager, it asks one for their PIN here and sends the same change again.
// Render `approval` once on the page that uses this.
export function useApproval(managers: Manager[]) {
  const { t } = useI18n(), { run, busy, confirm } = useSend(), settle = useRef<((yes: { managerId: string; pin: string } | null) => void) | null>(null)
  const [asking, setAsking] = useState<string | null>(null), [who, setWho] = useState(managers[0]?.id ?? ''), [pin, setPin] = useState('')
  useEffect(() => () => settle.current?.(null), [])
  const send = async (url: string, method: string, body: Record<string, unknown>): Promise<Sent> => {
    for (let approval: { managerId: string; pin: string } | null = null; ;) {
      const res: Sent = await run(url, method, approval ? { ...body, approval } : body)
      if (res.code !== 'APPROVAL') { setAsking(null); return res }
      setPin(''); setAsking(res.error ?? '')
      approval = await new Promise(resolve => { settle.current = resolve })
      if (!approval) { setAsking(null); return { ...res, error: undefined, code: 'CANCELLED' } }
    }
  }
  const dialog = asking !== null && <Dialog title={t('till.approve')} onClose={() => settle.current?.(null)}><form className="stack" onSubmit={e => { e.preventDefault(); e.stopPropagation(); settle.current?.({ managerId: who, pin }) }}>
    <p role="alert">{asking}</p>
    {managers.length ? <><div className="field"><label htmlFor="approve-who">{t('till.manager')}</label><select id="approve-who" value={who} onChange={e => setWho(e.target.value)}>{managers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
      <div className="field"><label htmlFor="approve-pin">{t('till.pin')}</label><input id="approve-pin" type="password" inputMode="numeric" autoComplete="off" dir="ltr" required maxLength={8} autoFocus value={pin} onChange={e => setPin(e.target.value)} /></div></> : <p className="note">{t('till.noManager')}</p>}
    <div className="row">{managers.length > 0 && <button className="btn btn-main" disabled={busy}>{t('till.allow')}</button>}<button type="button" className="btn" onClick={() => settle.current?.(null)}>{t('common.cancel')}</button></div></form></Dialog>
  return { send, busy, approval: <>{dialog}{confirm}</> }
}
