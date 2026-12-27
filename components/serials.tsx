'use client'
import { X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { SERIAL_LENGTH, splitSerials } from '@/lib/serials'

// The serial numbers of some goods. A scanner types one and presses Enter; a pasted list goes in at once. `need`: how many there should be;
// `most`: how many there can be, when none is fine. `among`: the only ones it can be. `shelf`: where to look for ones to choose from.
type Shelf = { productId: string; variantId: string | null; locationId: string }
export function Serials({ name, value, onChange, need, most, among, shelf }: { name: string; value: string[]; onChange: (codes: string[]) => void; need?: number; most?: number; among?: string[]; shelf?: Shelf }) {
  const { t } = useI18n(), id = useId(), [text, setText] = useState(''), [there, setThere] = useState<string[]>([]), [note, setNote] = useState(''), where = shelf && `${shelf.productId}:${shelf.variantId ?? ''}:${shelf.locationId}`
  useEffect(() => {
    if (!shelf) return
    let over = false
    // Only to help choosing: without an answer, the number is typed or scanned.
    void fetch(`/api/admin/stock/serials?${new URLSearchParams({ product: shelf.productId, variant: shelf.variantId ?? '', location: shelf.locationId })}`, { headers: shownCompany() }).then(r => (r.ok ? r.json() : null)).then(d => { if (!over && d) setThere(d.codes) }).catch(() => undefined)
    return () => { over = true }
  }, [where]) // eslint-disable-line react-hooks/exhaustive-deps
  const choices = among ?? there, left = choices.filter(c => !value.includes(c)), whole = need !== undefined && need > 0 && value.length === need
  const add = (raw: string) => {
    const codes = splitSerials(raw).map(c => c.slice(0, SERIAL_LENGTH)), wrong = among && codes.find(c => !among.includes(c)), fresh = codes.filter(c => !value.includes(c))
    setText('')
    if (wrong) return setNote(t('serials.notAmong', { code: wrong }))
    setNote(codes.length && !fresh.length ? t('serials.already', { code: codes[0] }) : '')
    if (fresh.length) onChange([...value, ...fresh])
  }
  const count = need !== undefined ? t('serials.of', { count: value.length, need }) : t('serials.count', { count: value.length })
  return <div className="serials" role="group" aria-label={`${t('serials.title')}: ${name}`}>
    <div className="serials-head"><span>{t('serials.title')}</span><span className={whole ? 'pill pill-ok' : need !== undefined && value.length !== need ? 'pill pill-wait' : 'pill'}>{count}</span></div>
    {value.length > 0 && <ul className="chips">{value.map(c => <li key={c}><bdi className="ltr">{c}</bdi><button type="button" aria-label={t('serials.remove', { code: c })} onClick={() => { setNote(''); onChange(value.filter(x => x !== c)) }}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
    {(need === undefined || value.length < need) && (most === undefined || value.length < most) && <input className="ltr" list={left.length ? id : undefined} autoComplete="off" autoCapitalize="characters" aria-label={`${t('serials.add')}: ${name}`} placeholder={t('serials.scan')} value={text} onChange={e => { const v = e.target.value; if (left.includes(v)) add(v); else setText(v) }}
      onPaste={e => { const pasted = e.clipboardData.getData('text'); if (/[\n\t,;]/.test(pasted)) { e.preventDefault(); add(pasted) } }} onBlur={() => { if (text.trim()) add(text) }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) add(text) } }} />}
    {left.length > 0 && <datalist id={id}>{left.slice(0, 300).map(c => <option key={c} value={c} />)}</datalist>}
    {note && <small className="problem" role="alert">{note}</small>}
  </div>
}
