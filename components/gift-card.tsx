'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput } from '@/components/num-input'
import { PrintSheet } from '@/components/print-sheet'
import { CustomerPicker } from '@/components/customer-picker'
import { useSend } from '@/components/use-send'
import { code128Path } from '@/lib/code128'
import { MIN_CARD, cleanCard, newCardCode, showCard } from '@/lib/codes'
import { formatDay } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import type { FoundCustomer } from '@/lib/receivables-server'
import { poundsIn } from '@/lib/till'

const HOW = ['CASH', 'CASH_LBP', 'CARD', 'BANK_TRANSFER'] as const
type Form = { clientRef: string; code: string; method: string; amount: number | null; lbp: number | null; endsOn: string; reason: string; customer: FoundCustomer | null }
type Made = { code: string; amount: number; endsOn: string }
// Makes a gift card: sold at the till for money (`sell`), or given for nothing. The code is shown and printed here, once.
export function NewGiftCard({ sell, rate, company, picks }: { sell?: boolean; rate: number | null; company: string; picks?: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState(''), [form, setForm] = useState<Form | null>(null), [made, setMade] = useState<Made | null>(null)
  const set = (next: Partial<Form>) => { setError(''); setForm(f => f && { ...f, ...next }) }, pounds = sell && form?.method === 'CASH_LBP', amount = pounds ? (form.lbp ? poundsIn(form.lbp, rate!) : null) : form?.amount ?? null
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); e.stopPropagation(); const f = form!, res = await run(sell ? '/api/admin/till/gift-cards' : '/api/admin/gift-cards', 'POST', { clientRef: f.clientRef, code: f.code, amount, customerId: f.customer?.id ?? null, endsOn: f.endsOn || null, ...(sell ? { method: f.method, rate, ...(pounds ? { lbp: f.lbp } : {}) } : { reason: f.reason }) })
    if (res.ok) { setForm(null); setMade({ code: cleanCard(f.code), amount: amount!, endsOn: f.endsOn }); router.refresh() } else setError(res.error ?? '')
  }
  return <><button type="button" className={sell ? 'btn' : 'btn btn-main'} onClick={() => { setError(''); setForm({ clientRef: crypto.randomUUID(), code: showCard(newCardCode()), method: 'CASH', amount: null, lbp: null, endsOn: '', reason: '', customer: null }) }}>{t(sell ? 'gifts.sell' : 'gifts.give')}</button>
    {form && <Dialog title={t(sell ? 'gifts.sell' : 'gifts.give')} onClose={() => setForm(null)}>{picks && <CustomerPicker chosen={form.customer} url="/api/admin/till/customers" onPick={customer => set({ customer })} />}<form className="stack" onSubmit={save}>{!sell && <p>{t('gifts.give.hint')}</p>}<div className="grid2">
      {sell && <div className="field"><label htmlFor="gift-method">{t('bills.method')}</label><select id="gift-method" value={form.method} onChange={e => set({ method: e.target.value })}>{HOW.filter(m => m !== 'CASH_LBP' || rate).map(m => <option key={m} value={m}>{t(`till.method.${m}`)}</option>)}</select></div>}
      <div className="field"><label htmlFor="gift-amount">{t(pounds ? 'receive.lbp' : 'gifts.amount')}</label>{pounds ? <><NumInput id="gift-amount" required value={form.lbp} onValue={lbp => set({ lbp })} />{amount !== null && <small>{t('receive.is', { amount: formatMoney(amount, locale) })}</small>}</> : <MoneyInput id="gift-amount" required cents={form.amount} onCents={n => set({ amount: n })} />}</div>
      <div className="field"><label htmlFor="gift-code">{t('gifts.code')}</label><input id="gift-code" dir="ltr" required autoComplete="off" maxLength={60} value={form.code} onChange={e => set({ code: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /><small>{t('gifts.code.hint')}</small></div>
      <div className="field"><label htmlFor="gift-until">{t('gifts.until')}</label><input id="gift-until" type="date" value={form.endsOn} onChange={e => set({ endsOn: e.target.value })} /><small>{t('gifts.until.hint')}</small></div>
      {!sell && <div className="field"><label htmlFor="gift-reason">{t('bills.why')}</label><input id="gift-reason" dir="auto" required minLength={3} maxLength={300} value={form.reason} onChange={e => set({ reason: e.target.value })} /></div>}</div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !amount || cleanCard(form.code).length < MIN_CARD}>{t(sell ? 'gifts.sell.save' : 'common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}
    {made && <Dialog title={t('gifts.made')} onClose={() => setMade(null)}><p>{t('gifts.made.hint')}</p><p className="gift-code ltr">{showCard(made.code)}</p><div className="row"><PrintSheet label={t('gifts.print')} only><Card made={made} company={company} /></PrintSheet><button type="button" className="btn btn-main" onClick={() => setMade(null)}>{t('common.close')}</button></div></Dialog>}{confirm}</>
}
function Card({ made, company }: { made: Made; company: string }) {
  const { t, locale } = useI18n(), bars = code128Path(made.code, 40)
  return <article className="receipt" lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}><header><strong><bdi>{company}</bdi></strong><strong className="receipt-title">{t('till.method.GIFT_CARD')}</strong><strong className="gift-worth">{formatMoney(made.amount, locale)}</strong></header>
    <svg viewBox={`0 0 ${bars.width} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={bars.d} fill="#000" /></svg><p className="ltr">{showCard(made.code)}</p>{made.endsOn && <p>{t('gifts.until')} {formatDay(new Date(`${made.endsOn}T00:00:00Z`), locale)}</p>}</article>
}
