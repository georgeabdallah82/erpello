'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useApproval, type Manager } from '@/components/use-approval'
import { send, shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { formatDateTime } from '@/lib/i18n'
import { forgetTill, keepSale, keptSales, markSale, removeSale, type KeptSale } from '@/lib/till-device'
import { lateNumber } from '@/lib/till-offline'

// No answer from Erpello, or none that means anything: the sale can be kept and sent later.
export const isDown = (status: number) => status === 0 || status >= 502
type Stop = '' | 'signIn' | 'open'
// The sales this computer keeps, and sending them: oldest first, one at a time, in one tab. `down`: whether Erpello can be reached.
export function useKept(cashierId: string, onSent: () => void) {
  const { t } = useI18n(), [all, setAll] = useState<KeptSale[]>([]), [down, setDown] = useState(false), [stop, setStop] = useState<Stop>(''), [sent, setSent] = useState({ n: 0, check: 0 }), sending = useRef(false), after = useRef(onSent)
  useEffect(() => { after.current = onSent })
  const look = useCallback(() => setAll(keptSales()), [])
  const sendAll = useCallback(async () => {
    const work = async () => {
      let n = 0, check = 0
      setStop('')
      for (const s of keptSales().filter(x => x.cashierId === cashierId && !x.error)) {
        const res = await send('/api/admin/till/sales', 'POST', s.body, t('error.network'))
        if (res.ok) { removeSale(s.ref); n++; if (res.data.toCheck) check++; setDown(false); continue }
        if (isDown(res.status)) { setDown(true); break }
        if (res.status === 401) { setStop('signIn'); break }
        if (res.code === 'NO_SHIFT') { setStop('open'); break }
        // Erpello had trouble of its own or asked to wait, or this browser is in another company now: next time.
        if (res.status >= 500 || res.status === 429 || res.code === 'OTHER_COMPANY') break
        markSale(s.ref, res.error || t('error.generic'))
      }
      look()
      if (n) { setSent(was => ({ n: was.n + n, check: was.check + check })); after.current() }
    }
    if (sending.current) return
    sending.current = true
    try { await (navigator.locks ? navigator.locks.request('erpello-kept', { ifAvailable: true }, lock => (lock ? work() : undefined)) : work()) } finally { sending.current = false }
  }, [cashierId, t, look])
  const ping = useCallback(async () => {
    try { const res = await fetch('/api/health', { cache: 'no-store', headers: shownCompany() }); setDown(!res.ok); return res.ok } catch { setDown(true); return false }
  }, [])
  useEffect(() => {
    look(); void sendAll()
    const lost = () => setDown(true), back = () => { void ping().then(ok => { if (ok) void sendAll() }) }, storage = (e: StorageEvent) => { if (e.key?.startsWith('erpello-kept:')) look() }
    if (!navigator.onLine) lost()
    window.addEventListener('offline', lost); window.addEventListener('online', back); window.addEventListener('storage', storage)
    return () => { window.removeEventListener('offline', lost); window.removeEventListener('online', back); window.removeEventListener('storage', storage) }
  }, [look, ping, sendAll])
  const mine = all.filter(s => s.cashierId === cashierId), waiting = mine.filter(s => !s.error), waits = waiting.length > 0
  // While something waits, or nothing answers, look again every few seconds.
  useEffect(() => { if (!down && !waits) return; const timer = setInterval(() => { void ping().then(ok => { if (ok) void sendAll() }) }, 10_000); return () => clearInterval(timer) }, [down, waits, ping, sendAll])
  return { down, setDown, stop, sent, waiting, failed: mine.filter(s => s.error), others: all.some(s => s.cashierId !== cashierId), look, sendAll, keep: (s: KeptSale) => { const ok = keepSale(s); look(); return ok }, clearSent: () => setSent({ n: 0, check: 0 }) }
}
type Kept = ReturnType<typeof useKept>

export function KeptNotes({ kept, managers, at, timeZone }: { kept: Kept; managers: Manager[]; at: string | null; timeZone: string }) {
  const { t, locale } = useI18n(), [open, setOpen] = useState(false), { send: ask, busy, approval } = useApproval(managers), [error, setError] = useState('')
  const drop = async (s: KeptSale) => { setError(''); const res = await ask('/api/admin/till/unsent', 'POST', { clientRef: s.ref, total: s.total, madeAt: s.madeAt, lines: s.lines }); if (res.ok) { removeSale(s.ref); kept.look() } else setError(res.error ?? '') }
  const again = (s: KeptSale) => { markSale(s.ref, undefined); kept.look(); void kept.sendAll() }
  const list = [...kept.failed, ...kept.waiting], when = (d: string) => formatDateTime(d, locale, timeZone)
  if (!kept.down && !list.length && !kept.sent.n && !kept.others) return null
  return <div className="till-kept" role="status" data-bad={kept.down || kept.failed.length ? '' : undefined}>
    {kept.down && <strong>{t(!at ? 'till.offline.never' : 'till.offline')}</strong>}{kept.down && at && <span>{t('till.offline.list', { time: when(at) })}</span>}
    {kept.waiting.length > 0 && <span>{t('till.unsent', { n: kept.waiting.length })}</span>}{kept.failed.length > 0 && <strong>{t('till.unsent.failed', { n: kept.failed.length })}</strong>}
    {kept.stop === 'signIn' && <a href="/admin/login">{t('till.unsent.signIn')}</a>}{kept.stop === 'open' && <span>{t('till.unsent.open')}</span>}
    {kept.sent.n > 0 && <span>{t('till.sent', { n: kept.sent.n })}</span>}{kept.sent.check > 0 && <span>{t('till.sent.check', { n: kept.sent.check })}</span>}{kept.others && <span>{t('till.unsent.others')}</span>}
    {list.length > 0 && <button type="button" className="btn btn-small" onClick={() => setOpen(true)}>{t('till.unsent.see')}</button>}{!list.length && kept.sent.n > 0 && !kept.down && <button type="button" className="btn btn-small" onClick={kept.clearSent}>{t('common.close')}</button>}
    {open && <Dialog title={t('till.unsent.title')} onClose={() => setOpen(false)}><ul className="plain-list">{list.map(s => <li key={s.ref} className="stack"><div className="row spread"><strong className="ltr">{lateNumber(s.ref)}</strong><span>{when(s.madeAt)}</span><strong>{formatMoney(s.total, locale)}</strong></div>
      <span className="muted">{s.lines.map((l, i) => <span key={i}>{i > 0 && ', '}<bdi>{l.name}</bdi></span>)}</span>{s.error ? <><p className="note note-bad">{s.error}</p><div className="row"><button type="button" className="btn btn-small" onClick={() => again(s)}>{t('till.unsent.again')}</button><button type="button" className="btn btn-small btn-danger" disabled={busy || kept.down} onClick={() => void drop(s)}>{t('till.unsent.drop')}</button></div></> : <span>{t('till.unsent.waiting')}</span>}</li>)}</ul>
      {kept.failed.length > 0 && <p className="muted">{t('till.unsent.dropHint')}</p>}{error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button type="button" className="btn" onClick={() => setOpen(false)}>{t('common.close')}</button></div></Dialog>}{approval}</div>
}
// Before a till is opened: sales from an earlier shift still wait on this computer.
export function StillKept({ cashierId }: { cashierId: string }) {
  const { t } = useI18n(), [n, setN] = useState(0)
  useEffect(() => setN(keptSales().filter(s => s.cashierId === cashierId).length), [cashierId])
  return n ? <p className="note note-bad">{t('till.unsent', { n })} {t('till.unsent.open')}</p> : null
}
// Whoever signs in next finds nothing of the last person's till.
export function ForgetTill() { useEffect(() => { void forgetTill() }, []); return null }
