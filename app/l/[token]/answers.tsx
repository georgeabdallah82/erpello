'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Gateway = { configure(options: object): void; showPaymentPage(): void }
const Problem = ({ text }: { text: string }) => text ? <p className="note note-bad" role="alert">{text}</p> : null
const useAnswer = (token: string) => { const { locale } = useI18n(), { run, busy } = useSend(); return { busy, answer: (body: object) => run(`/api/link/${token}?lang=${locale}`, 'POST', body) } }

export function PrintButton() { const { t } = useI18n(); return <button type="button" className="btn" onClick={() => window.print()}>{t('purchases.print')}</button> }

// The card is typed on the gateway's own secure page, never here.
export function PayButton({ token, amount }: { token: string; amount: string }) {
  const { t } = useI18n(), { answer } = useAnswer(token), [busy, setBusy] = useState(false), [error, setError] = useState('')
  // Coming back with the browser's Back button shows this page as it was left.
  useEffect(() => { const back = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload() }; window.addEventListener('pageshow', back); return () => window.removeEventListener('pageshow', back) }, [])
  const pay = async () => {
    setBusy(true); setError('')
    const res = await answer({ action: 'pay' })
    if (!res.ok) { setBusy(false); setError(res.error ?? ''); if (res.code === 'ALREADY_PAID') window.location.reload(); return }
    const script = document.createElement('script'), failed = () => { setBusy(false); setError(t('pay.err.start')) }
    script.src = res.data.script; script.onerror = failed
    script.onload = () => { const page = (window as unknown as { Checkout?: Gateway }).Checkout; if (!page) return failed(); page.configure({ merchant: res.data.merchant, session: { id: res.data.session } }); page.showPaymentPage() }
    document.body.appendChild(script)
  }
  return <><button type="button" className="btn btn-main" disabled={busy} onClick={pay}>{busy ? t('pay.opening') : t('pay.card', { amount })}</button><Problem text={error} /></>
}

export function QuoteAnswer({ token, version }: { token: string; version: number }) {
  const { t } = useI18n(), router = useRouter(), { busy, answer } = useAnswer(token), [form, setForm] = useState<{ yes: boolean; by: string; reason: string } | null>(null), [error, setError] = useState('')
  const open = (yes: boolean) => { setError(''); setForm({ yes, by: '', reason: '' }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await answer({ action: form!.yes ? 'accept' : 'decline', version, by: form!.by, reason: form!.reason }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  const title = form && t(form.yes ? 'link.accept' : 'link.decline')
  return <><button type="button" className="btn btn-main" onClick={() => open(true)}>{t('link.accept')}</button><button type="button" className="btn" onClick={() => open(false)}>{t('link.decline')}</button>
    {form && <Dialog title={title!} onClose={() => setForm(null)}><form className="stack" onSubmit={save}>{form.yes && <p>{t('link.accept.body')}</p>}
      <div className="field"><label htmlFor="answer-by">{t('link.yourName')}</label><input id="answer-by" dir="auto" required minLength={2} maxLength={80} autoComplete="name" value={form.by} onChange={e => setForm({ ...form, by: e.target.value })} /></div>
      {!form.yes && <div className="field"><label htmlFor="answer-why">{t('link.why')}</label><input id="answer-why" dir="auto" maxLength={200} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>}
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{title}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}</>
}

export function DriverButtons({ token, id, number }: { token: string; id: string; number: string }) {
  const { t } = useI18n(), router = useRouter(), { busy, answer } = useAnswer(token), [form, setForm] = useState<{ here: boolean; cash: number | null; reason: string } | null>(null), [error, setError] = useState('')
  const open = (here: boolean) => { setError(''); setForm({ here, cash: null, reason: '' }) }
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await answer(form!.here ? { action: 'arrived', id, cash: form!.cash ?? 0 } : { action: 'back', id, reason: form!.reason }); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  const title = form && t(form.here ? 'link.arrived' : 'link.back')
  return <><div className="row"><button type="button" className="btn btn-main" aria-label={`${t('link.arrived')}: ${number}`} onClick={() => open(true)}>{t('link.arrived')}</button><button type="button" className="btn" aria-label={`${t('link.back')}: ${number}`} onClick={() => open(false)}>{t('link.back')}</button></div>
    {form && <Dialog title={title!} onClose={() => setForm(null)}><form className="stack" onSubmit={save}>
      {form.here ? <div className="field"><label htmlFor="driver-cash">{t('link.cash')}</label><MoneyInput id="driver-cash" cents={form.cash} onCents={cash => setForm({ ...form, cash })} /><small>{t('link.cash.hint')}</small></div>
        : <div className="field"><label htmlFor="driver-why">{t('bills.why')}</label><input id="driver-why" dir="auto" required minLength={3} maxLength={200} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>}
      <Problem text={error} /><div className="row"><button className="btn btn-main" disabled={busy}>{title}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}</>
}
