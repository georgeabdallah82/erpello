'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Confirm } from '@/components/confirm'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { COMPARE_RULES, PRICE_MODES, ROUNDINGS, isPercent, type PriceChange, type PricePreview } from '@/lib/bulk-prices'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'

const SHOWN = 200
export function PriceForm({ categories, vendors, last }: { categories: { id: string; name: string }[]; vendors: string[]; last: { when: string; by: string; count: number } | null }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [scope, setScope] = useState('all:'), [change, setChange] = useState<Omit<PriceChange, 'value'> & { value: number | null }>({ mode: 'up-percent', value: null, rounding: 'none', compareAt: 'keep' })
  const [rows, setRows] = useState<PricePreview[] | null>(null), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [undoing, setUndoing] = useState(false)
  const update = (next: Partial<typeof change>) => { setChange(c => ({ ...c, ...next })); setRows(null); setNote(null) }
  const ask = async (extra: object) => {
    setNote(null)
    const at = scope.indexOf(':'), res = await run('/api/admin/products/prices', 'POST', { scope: { type: scope.slice(0, at), value: scope.slice(at + 1) }, change, ...extra })
    if (!res.ok && res.error) setNote({ ok: false, text: res.error })
    return res
  }
  const preview = async () => { const res = await ask({}); setRows(res.ok ? res.data.rows : null) }
  const apply = async () => {
    const res = await ask({ apply: true, expected: rows!.map(r => `${r.id}:${r.price}:${r.newPrice}`).join() })
    setRows(null)
    if (res.ok) { setNote({ ok: true, text: t('prices.done', { count: res.data.count }) }); router.refresh() }
  }
  const undo = async () => {
    const res = await run('/api/admin/products/prices', 'POST', { action: 'undo' })
    setUndoing(false); setRows(null)
    if (res.ok) { setNote({ ok: !res.data.skipped, text: t(res.data.skipped ? 'prices.undone.some' : 'prices.undone', res.data) }); router.refresh() } else if (res.error) setNote({ ok: false, text: res.error })
  }
  const price = (cents: number | null) => <span className="ltr">{cents === null ? '' : formatMoney(cents, locale)}</span>
  const stop = rows?.some(r => r.problem)
  return <div className="stack">
    {last && <div className="note row"><span>{t('prices.last', last)}</span><button type="button" className="btn btn-small" disabled={busy} onClick={() => setUndoing(true)}>{t('prices.undo')}</button></div>}
    <form className="card" onSubmit={e => { e.preventDefault(); void preview() }}><div className="grid2">
      <div className="field"><label htmlFor="scope">{t('prices.which')}</label><select id="scope" value={scope} onChange={e => { setScope(e.target.value); setRows(null) }}><option value="all:">{t('prices.which.all')}</option>
        {categories.length > 0 && <optgroup label={t('products.categories')}>{categories.map(c => <option key={c.id} value={`category:${c.id}`}>{c.name}</option>)}</optgroup>}
        {vendors.length > 0 && <optgroup label={t('products.vendor')}>{vendors.map(v => <option key={v} value={`supplier:${v}`}>{v}</option>)}</optgroup>}</select></div>
      <div className="field"><label htmlFor="mode">{t('prices.how')}</label><select id="mode" value={change.mode} onChange={e => update({ mode: e.target.value as PriceChange['mode'], value: null })}>{PRICE_MODES.map(m => <option key={m} value={m}>{t(`prices.mode.${m}`)}</option>)}</select></div>
      <div className="field"><label htmlFor="value">{t(isPercent(change.mode) ? 'prices.percent' : 'prices.amount')}</label>{isPercent(change.mode) ? <NumInput key="percent" id="value" decimals value={change.value} onValue={value => update({ value })} /> : <MoneyInput key="amount" id="value" cents={change.value} onCents={value => update({ value })} />}</div>
      <div className="field"><label htmlFor="rounding">{t('prices.rounding')}</label><select id="rounding" value={change.rounding} onChange={e => update({ rounding: e.target.value as PriceChange['rounding'] })}>{ROUNDINGS.map(r => <option key={r} value={r}>{t(`prices.rounding.${r}`)}</option>)}</select></div>
      <div className="field"><label htmlFor="compare">{t('products.compareAt')}</label><select id="compare" value={change.compareAt} onChange={e => update({ compareAt: e.target.value as PriceChange['compareAt'] })}>{COMPARE_RULES.map(r => <option key={r} value={r}>{t(`prices.compare.${r}`)}</option>)}</select></div>
    </div><div className="row"><button className={rows ? 'btn' : 'btn btn-main'} disabled={busy}>{t('prices.preview')}</button></div></form>
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {rows && (rows.length ? <>
      {stop && <p className="note note-bad" role="alert">{t('prices.err.zero')}</p>}
      <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('prices.now')}</th><th className="num">{t('prices.new')}</th><th className="num">{t('products.compareAt')}</th></tr></thead><tbody>{rows.slice(0, SHOWN).map(r => <tr key={r.id}><td><bdi>{r.name}</bdi>{r.variant && <span className="muted">{' · '}<bdi>{r.variant}</bdi></span>}</td><td className="num">{price(r.price)}</td><td className="num"><strong>{price(r.newPrice)}</strong>{(r.belowCost || r.problem) && <div><span className="pill pill-bad">{t(r.problem ? 'prices.zero' : 'prices.belowCost')}</span></div>}</td><td className="num">{price(r.newCompareAt)}</td></tr>)}</tbody></table></div>
      {rows.length > SHOWN && <p className="muted">{t('prices.more', { shown: SHOWN, count: rows.length })}</p>}
      <div className="row"><button type="button" className="btn btn-main" disabled={busy || stop} onClick={apply}>{t('prices.apply', { count: rows.length })}</button></div></> : <p className="card">{t('prices.err.same')}</p>)}
    {undoing && last && <Confirm title={t('prices.undo')} body={t('prices.undo.body', { count: last.count })} action={t('prices.undo')} busy={busy} onYes={undo} onClose={() => setUndoing(false)} />}
    {confirm}
  </div>
}
