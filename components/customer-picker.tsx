'use client'
import { useEffect, useRef, useState } from 'react'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import type { FoundCustomer } from '@/lib/receivables-server'

// Finds a customer by name, code or phone, and shows who was chosen.
export function CustomerPicker({ chosen, url = '/api/admin/receivables', onPick }: { chosen: FoundCustomer | null; url?: string; onPick: (c: FoundCustomer | null) => void }) {
  const { t } = useI18n(), [text, setText] = useState(''), [found, setFound] = useState<FoundCustomer[] | null>(null), [error, setError] = useState(''), asked = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const find = async (q: string) => {
    clearTimeout(timer.current); const mine = ++asked.current; setError('')
    if (q.trim().length < 2) return setFound(null)
    try {
      const res = await fetch(`${url}?${new URLSearchParams({ q })}`, { headers: shownCompany() }), data = await res.json()
      if (mine !== asked.current) return
      if (res.ok) setFound(data.customers); else { setFound(null); setError(data.error || t('error.generic')) }
    } catch { if (mine === asked.current) { setFound(null); setError(t('error.network')) } }
  }
  const pick = (c: FoundCustomer) => { asked.current++; setText(''); setFound(null); onPick(c) }
  if (chosen) return <div className="stack"><h2>{t('invoices.customer')}</h2><div className="row"><strong><bdi>{chosen.name}</bdi></strong><span className="muted ltr">{chosen.code}</span><button type="button" className="btn btn-small" onClick={() => onPick(null)}>{t('invoices.otherCustomer')}</button></div></div>
  return <div className="stack"><div className="field"><label htmlFor="find-customer">{t('invoices.customer')}</label><input id="find-customer" type="search" dir="auto" autoComplete="off" value={text} placeholder={t('invoices.customer.hint')} onChange={e => { const q = e.target.value; setText(q); clearTimeout(timer.current); timer.current = setTimeout(() => void find(q), 300) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void find(text) } }} /></div>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    {found && (found.length ? <ul className="found" aria-label={t('page.customers')}>{found.map(c => <li key={c.id}><button type="button" className="btn" onClick={() => pick(c)}><span><bdi>{c.name}</bdi> <span className="muted ltr">{c.code}</span></span><span className="muted ltr">{c.phone}</span></button></li>)}</ul> : <p role="status">{t('invoices.noCustomer')}</p>)}</div>
}
