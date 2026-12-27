'use client'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { RECEIVE_METHODS, centsOf, lbpOf, type ReceiveMethod } from '@/lib/receivables'

export type Money = { method: ReceiveMethod | ''; amount: number | null; lbp: number | null; rate: number | null }
export const paidCents = (m: Money) => (m.method === 'CASH_LBP' ? (m.lbp && m.rate ? centsOf(m.lbp, m.rate) : null) : m.amount)
// How a customer pays, and how much: in dollars, or in pounds at a rate. `due`: what there is to pay. `later`: paying nothing now is a choice.
export function MoneyFields({ value, due, later, onChange }: { value: Money; due: number; later?: boolean; onChange: (next: Partial<Money>) => void }) {
  const { t, locale } = useI18n(), pounds = value.method === 'CASH_LBP', cents = paidCents(value)
  return <><div className="field"><label htmlFor="money-method">{t('bills.method')}</label><select id="money-method" value={value.method} onChange={e => { const method = e.target.value as Money['method']; onChange({ method, amount: value.amount ?? due, ...(method === 'CASH_LBP' && value.rate ? { lbp: lbpOf(value.amount ?? due, value.rate) } : {}) }) }}>{later && <option value="">{t('invoices.payLater')}</option>}{RECEIVE_METHODS.map(m => <option key={m} value={m}>{t(`bills.method.${m}`)}</option>)}</select></div>
    {pounds ? <><div className="field"><label htmlFor="money-rate">{t('receive.rate')}</label><NumInput id="money-rate" required value={value.rate} onValue={rate => onChange({ rate, ...(rate ? { lbp: lbpOf(value.amount ?? due, rate) } : {}) })} /></div>
      <div className="field"><label htmlFor="money-lbp">{t('receive.lbp')}</label><NumInput id="money-lbp" required value={value.lbp} onValue={lbp => onChange({ lbp })} />{cents !== null && <small>{t('receive.is', { amount: formatMoney(cents, locale) })}</small>}</div></>
      : value.method && <div className="field"><label htmlFor="money-amount">{t('bills.amount')}</label><MoneyInput id="money-amount" required cents={value.amount} onCents={amount => onChange({ amount })} /></div>}</>
}
