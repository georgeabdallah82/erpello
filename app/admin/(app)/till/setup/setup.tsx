'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import { SCALE_VALUES, readScale, valueDigits, type ScaleRule } from '@/lib/scale-labels'

function useSave() {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState(''), [saved, setSaved] = useState(false)
  const save = async (url: string, method: string, body: unknown) => { setError(''); setSaved(false); const res = await run(url, method, body); if (res.ok) { setSaved(true); router.refresh() } else setError(res.error ?? ''); return res.ok }
  return { save, busy, clear: () => { setError(''); setSaved(false) }, said: <>{error && <p className="note note-bad" role="alert">{error}</p>}{saved && <p className="note note-ok" role="status">{t('common.saved')}</p>}{confirm}</> }
}
export function Rate({ rate, canEdit }: { rate: number | null; canEdit: boolean }) {
  const { t } = useI18n(), { save, busy, said } = useSave(), [value, setValue] = useState(rate)
  if (!canEdit) return <p><strong>{rate ? t('till.rateNow', { rate: rate.toLocaleString('en-US') }) : t('till.err.noRate')}</strong></p>
  return <form className="stack" onSubmit={e => { e.preventDefault(); void save('/api/admin/till/rate', 'POST', { rate: value }) }}><div className="row filters"><div className="field"><label htmlFor="rate">{t('receive.rate')}</label><NumInput id="rate" required value={value} onValue={setValue} /></div><button className="btn btn-main" disabled={busy || !value || value === rate}>{t('till.rate.save')}</button></div>{said}</form>
}
type Row = { id: string; name: string; locationId: string; location: string; active: boolean; open: boolean }
export function Registers({ rows, locations }: { rows: Row[]; locations: { id: string; name: string }[] }) {
  const { t } = useI18n(), { save, busy, said, clear } = useSave(), [editing, setEditing] = useState<Row | null>(null), open = (r: Row) => { clear(); setEditing(r) }
  return <section className="stack"><div className="row spread"><h2>{t('till.registers')}</h2>{locations.length > 0 && <button type="button" className="btn" onClick={() => open({ id: '', name: '', locationId: locations[0].id, location: '', active: true, open: false })}>{t('till.register.add')}</button>}</div>
    {!locations.length ? <p className="card">{t('till.noLocation')}</p> : rows.length ? <div className="table-wrap"><table><thead><tr><th>{t('common.name')}</th><th>{t('stock.location')}</th><th>{t('common.status')}</th><th aria-label={t('common.edit')} /></tr></thead><tbody>{rows.map(r => <tr key={r.id}><td><strong><bdi>{r.name}</bdi></strong></td><td><bdi>{r.location}</bdi></td><td><span className={r.open ? 'pill pill-ok' : 'pill'}>{t(!r.active ? 'locations.offState' : r.open ? 'till.isOpen' : 'till.isClosed')}</span></td><td className="actions"><button type="button" className="btn btn-small" aria-label={`${t('common.edit')}: ${r.name}`} onClick={() => open(r)}>{t('common.edit')}</button></td></tr>)}</tbody></table></div> : <p className="card">{t('till.registers.empty')}</p>}
    {editing && <Dialog title={t(editing.id ? 'till.register.edit' : 'till.register.add')} onClose={() => setEditing(null)}><form className="stack" onSubmit={async e => { e.preventDefault(); if (await save('/api/admin/till/registers', editing.id ? 'PATCH' : 'POST', editing)) setEditing(null) }}>
      <div className="field"><label htmlFor="register-name">{t('common.name')}</label><input id="register-name" dir="auto" required maxLength={60} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="register-location">{t('stock.location')}</label><select id="register-location" disabled={editing.open} value={editing.locationId} onChange={e => setEditing({ ...editing, locationId: e.target.value })}>{locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select><small>{t('till.register.hint')}</small></div>
      {editing.id && <label className="tick"><input type="checkbox" disabled={editing.open} checked={editing.active} onChange={e => setEditing({ ...editing, active: e.target.checked })} /><span>{t('locations.on')}</span></label>}
      {said}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button></div></form></Dialog>}</section>
}
type RuleSet = { discount: number; return: number; difference: number; step: number; note: string }
export function Rules({ rules }: { rules: RuleSet }) {
  const { t } = useI18n(), { save, busy, said } = useSave(), [f, setF] = useState(rules), set = (next: Partial<RuleSet>) => setF({ ...f, ...next })
  return <form className="card stack" onSubmit={e => { e.preventDefault(); void save('/api/admin/till/rules', 'PATCH', f) }}><h2>{t('till.rules')}</h2><div className="grid2">
    <div className="field"><label htmlFor="rule-discount">{t('till.rule.discount')}</label><NumInput id="rule-discount" required value={f.discount} empty={0} onValue={n => set({ discount: n ?? 0 })} /><small>{t('till.rule.discount.hint')}</small></div>
    <div className="field"><label htmlFor="rule-return">{t('till.rule.return')}</label><MoneyInput id="rule-return" required cents={f.return} empty={0} onCents={n => set({ return: n ?? 0 })} /><small>{t('till.rule.return.hint')}</small></div>
    <div className="field"><label htmlFor="rule-difference">{t('till.rule.difference')}</label><MoneyInput id="rule-difference" required cents={f.difference} empty={0} onCents={n => set({ difference: n ?? 0 })} /><small>{t('till.rule.difference.hint')}</small></div>
    <div className="field"><label htmlFor="rule-step">{t('till.rule.step')}</label><NumInput id="rule-step" required value={f.step} onValue={n => set({ step: n ?? 1 })} /><small>{t('till.rule.step.hint')}</small></div></div>
    <div className="field"><label htmlFor="rule-note">{t('till.rule.note')}</label><textarea id="rule-note" dir="auto" rows={2} maxLength={500} value={f.note} onChange={e => set({ note: e.target.value })} /></div>{said}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button></div></form>
}
export function Scale({ rule }: { rule: ScaleRule | null }) {
  const { t, locale } = useI18n(), { save, busy, said } = useSave(), [on, setOn] = useState(!!rule), [f, setF] = useState<ScaleRule>(rule ?? { starts: '21', digits: 5, skip: 0, value: 'WEIGHT' }), [label, setLabel] = useState(''), left = valueDigits(f), read = readScale(label, f)
  return <form className="card stack" onSubmit={e => { e.preventDefault(); void save('/api/admin/till/scale', 'PATCH', { rule: on ? f : null }) }}><h2>{t('scale.title')}</h2><p>{t('scale.intro')}</p>
    <div className="field"><label htmlFor="scale-value">{t('scale.value')}</label><select id="scale-value" value={on ? f.value : 'NONE'} onChange={e => { const value = SCALE_VALUES.find(v => v === e.target.value); setOn(!!value); if (value) setF({ ...f, value }) }}>{(['NONE', ...SCALE_VALUES] as const).map(v => <option key={v} value={v}>{t(`scale.value.${v}`)}</option>)}</select>{on && f.value === 'PRICE' && <small>{t('scale.priceNote')}</small>}</div>
    {on && <><div className="grid2"><div className="field"><label htmlFor="scale-starts">{t('scale.starts')}</label><input id="scale-starts" dir="ltr" inputMode="numeric" autoComplete="off" required maxLength={3} pattern="2[0-9]{0,2}" value={f.starts} onChange={e => setF({ ...f, starts: e.target.value.trim() })} /></div>
      <div className="field"><label htmlFor="scale-digits">{t('scale.digits')}</label><select id="scale-digits" value={f.digits} onChange={e => setF({ ...f, digits: Number(e.target.value) })}>{[3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}</select></div></div>
      <label className="tick"><input type="checkbox" checked={f.skip === 1} onChange={e => setF({ ...f, skip: e.target.checked ? 1 : 0 })} /><span>{t('scale.skip')}</span></label>
      {(left < 4 || left > 6) && <p className="note note-bad" role="alert">{t('scale.err.rule')}</p>}
      <div className="field"><label htmlFor="scale-try">{t('scale.try')}</label><input id="scale-try" dir="ltr" inputMode="numeric" autoComplete="off" maxLength={20} value={label} onChange={e => setLabel(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} /><small role="status">{!label ? t('scale.try.hint') : !read ? t('scale.try.bad') : read.kind === 'WEIGHT' ? t('scale.try.weight', { item: read.codes[0], value: String(read.value / 1000) }) : t('scale.try.price', { item: read.codes[0], value: formatMoney(read.value, locale) })}</small></div></>}
    {said}<div className="row"><button className="btn btn-main" disabled={busy || (on && (left < 4 || left > 6))}>{t('common.save')}</button></div></form>
}
export function Pin({ has }: { has: boolean }) {
  const { t } = useI18n(), { save, busy, said } = useSave(), [pin, setPin] = useState('')
  return <form className="card stack" onSubmit={async e => { e.preventDefault(); if (await save('/api/admin/till/pin', 'POST', { pin })) setPin('') }}><h2>{t('till.myPin')}</h2><p>{t('till.myPin.hint')} {t(has ? 'till.myPin.has' : 'till.myPin.none')}</p>
    <div className="row filters"><div className="field"><label htmlFor="my-pin">{t('till.myPin.new')}</label><input id="my-pin" type="password" inputMode="numeric" autoComplete="off" dir="ltr" required minLength={4} maxLength={8} value={pin} onChange={e => setPin(e.target.value)} /></div><button className="btn" disabled={busy}>{t('common.save')}</button></div>{said}</form>
}
