'use client'
import { useState } from 'react'
import { useI18n } from '@/lib/i18n/client'
import { formatDay } from '@/lib/i18n'
import { SPLITS, splitAmount, type Split } from '@/lib/landed'
import type { DeliveryChoice } from '@/lib/landed-server'
import { formatMoney } from '@/lib/money'

// Which deliveries a freight or customs bill is for, and each one's part of it. The server splits it again, item by item.
export function DeliveryPicker({ deliveries, picked, by, amount, onPick, onSplit }: { deliveries: DeliveryChoice[]; picked: string[]; by: Split; amount: number; onPick: (ids: string[]) => void; onSplit: (by: Split) => void }) {
  const { t, locale } = useI18n(), [q, setQ] = useState(''), chosen = deliveries.filter(d => picked.includes(d.id)), text = q.trim().toLowerCase()
  const parts = splitAmount(amount, chosen.map(d => (by === 'VALUE' ? d.goods : d.pieces))), partOf = (id: string) => parts?.[chosen.findIndex(d => d.id === id)]
  // What is chosen always stays in sight.
  const others = deliveries.filter(d => !picked.includes(d.id) && (!text || `${d.number} ${d.supplier}`.toLowerCase().includes(text))), shown = [...chosen, ...others.slice(0, 8)]
  return <fieldset className="stack"><legend>{t('landed.deliveries')}</legend>
    <div className="grid2"><div className="field"><label htmlFor="landed-by">{t('landed.by')}</label><select id="landed-by" value={by} onChange={e => onSplit(e.target.value as Split)}>{SPLITS.map(s => <option key={s} value={s}>{t(`landed.by.${s}`)}</option>)}</select><small>{t(`landed.by.${by}.hint`)}</small></div>
      <div className="field"><label htmlFor="landed-find">{t('landed.find')}</label><input id="landed-find" type="search" dir="auto" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /></div></div>
    <div className="table-wrap"><table><thead><tr><th className="check-cell" aria-label={t('landed.choose')} /><th>{t('landed.delivery')}</th><th>{t('common.date')}</th><th className="num">{t('purchases.goods')}</th><th className="num">{t('landed.pieces')}</th><th className="num">{t('landed.part')}</th></tr></thead><tbody>{shown.map(d => <tr key={d.id}>
      <td className="check-cell"><input type="checkbox" aria-label={`${d.number} ${d.supplier}`} checked={picked.includes(d.id)} onChange={e => onPick(e.target.checked ? [...picked, d.id] : picked.filter(x => x !== d.id))} /></td>
      <td><span className="ltr">{d.number}</span><div className="muted"><bdi>{d.supplier}</bdi></div></td><td>{formatDay(new Date(`${d.day}T00:00:00Z`), locale)}</td><td className="num">{formatMoney(d.goods, locale)}</td><td className="num">{d.pieces.toLocaleString('en-US')}</td><td className="num">{partOf(d.id) === undefined ? '–' : <strong>{formatMoney(partOf(d.id)!, locale)}</strong>}</td></tr>)}</tbody></table></div>
    {!shown.length && <p className="muted">{t('landed.noMatch')}</p>}{others.length > 8 && <p className="muted">{t('landed.more')}</p>}
  </fieldset>
}
