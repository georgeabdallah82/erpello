'use client'
import { useEffect, useRef, useState } from 'react'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import type { Found } from '@/lib/stock-list'

// Finds an item by name or SKU, or by a barcode scanner (it types the code and presses Enter: one match is taken at
// once). `locationId`: whose stock to show next to each. `all`: also what isn't counted.
export function ItemPicker({ locationId, all, disabled, onPick }: { locationId: string; all?: boolean; disabled?: boolean; onPick: (item: Found) => void }) {
  const { t } = useI18n(), box = useRef<HTMLInputElement>(null), asked = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [text, setText] = useState(''), [found, setFound] = useState<Found[] | null>(null), [error, setError] = useState('')
  useEffect(() => () => clearTimeout(timer.current), [])
  const pick = (item: Found) => { asked.current++; setText(''); setFound(null); box.current?.focus(); onPick(item) }
  const find = async (q: string, take: boolean) => {
    clearTimeout(timer.current); const mine = ++asked.current; setError('')
    if (q.trim().length < 2) return setFound(null)
    try {
      const res = await fetch(`/api/admin/stock/find?${new URLSearchParams({ q, location: locationId, ...(all ? { all: '1' } : {}) })}`, { headers: shownCompany() }), data = await res.json()
      if (mine !== asked.current) return // an older question; something newer was typed
      if (!res.ok) { setFound(null); return setError(data.error || t('error.generic')) }
      if (take && data.items.length === 1) pick(data.items[0]); else setFound(data.items)
    } catch { if (mine === asked.current) { setFound(null); setError(t('error.network')) } }
  }
  return <div className="stack"><div className="field"><label htmlFor="find-item">{t('stock.find')}</label>
      <input id="find-item" ref={box} type="search" dir="auto" autoComplete="off" disabled={disabled} value={text} placeholder={t('stock.find.hint')} onChange={e => { const q = e.target.value; setText(q); clearTimeout(timer.current); timer.current = setTimeout(() => void find(q, false), 300) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void find(text, true) } }} /></div>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    {found && (found.length ? <ul className="found" aria-label={t('stock.found')}>{found.map(i => <li key={`${i.productId}:${i.variantId ?? ''}`}><button type="button" className="btn" onClick={() => pick(i)}><span><bdi>{i.name}</bdi>{i.size && <> · <bdi>{i.size}</bdi></>} <span className="muted ltr">{i.sku}</span></span><span className="muted">{t('stock.onHand')}: {qty(t, i.onHand, i.measure)}</span></button></li>)}</ul> : <p role="status">{t('stock.find.none')}</p>)}
  </div>
}
