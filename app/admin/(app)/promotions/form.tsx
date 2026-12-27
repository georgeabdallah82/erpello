'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { ItemPicker } from '@/components/item-picker'
import { NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { ALL_DAYS, WHOLE_DAY, type PromoKind } from '@/lib/promotions'
import type { PromotionRow } from '@/lib/promotions-server'

type Form = { id: string; name: string; kind: PromoKind; percent: number | null; buyCount: number | null; getCount: number | null; everything: boolean; named: { id: string; name: string }[]; categories: string[]; startsOn: string; endsOn: string; days: number; from: string; to: string; active: boolean }
const FRESH: Form = { id: '', name: '', kind: 'PERCENT', percent: null, buyCount: 2, getCount: 1, everything: false, named: [], categories: [], startsOn: '', endsOn: '', days: ALL_DAYS, from: '', to: '', active: true }
const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`, minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
const formOf = (r: PromotionRow): Form => ({ id: r.id, name: r.name, kind: r.kind, percent: r.percentBps / 100, buyCount: r.buyCount ?? 2, getCount: r.getCount ?? 1, everything: r.everything, named: r.named, categories: r.categories, startsOn: r.startsOn, endsOn: r.endsOn, days: r.days, from: r.fromMinute ? clock(r.fromMinute) : '', to: r.toMinute < WHOLE_DAY ? clock(r.toMinute) : '', active: r.active })
export function PromotionButton({ row, categories, days }: { row?: PromotionRow; categories: { id: string; name: string }[]; days: string[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<Form | null>(null), [error, setError] = useState(''), set = (next: Partial<Form>) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); const { named, from, to, ...f } = form!, res = await run('/api/admin/promotions', f.id ? 'PATCH' : 'POST', { ...f, products: named.map(p => p.id), fromMinute: from ? minutes(from) : 0, toMinute: to && to !== '00:00' ? minutes(to) : WHOLE_DAY })
    if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '')
  }
  const group = form?.kind === 'BUY_GET'
  return <><button type="button" className={row ? 'btn btn-small' : 'btn btn-main'} aria-label={row && `${t('common.edit')}: ${row.name}`} onClick={() => { setError(''); setForm(row ? formOf(row) : FRESH) }}>{t(row ? 'common.edit' : 'promos.add')}</button>
    {form && <Dialog title={t(form.id ? 'promos.edit' : 'promos.add')} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2">
      <div className="field"><label htmlFor="promo-name">{t('common.name')}</label><input id="promo-name" dir="auto" required minLength={2} maxLength={80} value={form.name} onChange={e => set({ name: e.target.value })} /><small>{t('promos.name.hint')}</small></div>
      <div className="field"><label htmlFor="promo-kind">{t('promos.kind')}</label><select id="promo-kind" value={form.kind} onChange={e => set({ kind: e.target.value as PromoKind, percent: e.target.value === 'BUY_GET' ? 100 : null })}><option value="PERCENT">{t('promos.kind.PERCENT')}</option><option value="BUY_GET">{t('promos.kind.BUY_GET')}</option></select></div>
      {group && <><div className="field"><label htmlFor="promo-buy">{t('promos.buy')}</label><NumInput id="promo-buy" required value={form.buyCount} onValue={buyCount => set({ buyCount })} /></div><div className="field"><label htmlFor="promo-get">{t('promos.get')}</label><NumInput id="promo-get" required value={form.getCount} onValue={getCount => set({ getCount })} /></div></>}
      <div className="field"><label htmlFor="promo-percent">{t(group ? 'promos.off.those' : 'promos.off')}</label><NumInput id="promo-percent" required decimals value={form.percent} onValue={percent => set({ percent })} /><small>{t(group ? 'promos.free.hint' : 'promos.off.hint')}</small></div></div>
      <fieldset className="stack"><legend>{t('promos.for')}</legend><label className="tick"><input type="checkbox" checked={form.everything} onChange={e => set({ everything: e.target.checked })} /><span>{t('promos.everything')}</span></label>
        {!form.everything && <>{categories.length > 0 && <div className="row">{categories.map(c => <label key={c.id} className="tick"><input type="checkbox" checked={form.categories.includes(c.id)} onChange={e => set({ categories: e.target.checked ? [...form.categories, c.id] : form.categories.filter(x => x !== c.id) })} /><span><bdi>{c.name}</bdi></span></label>)}</div>}
          <ItemPicker locationId="" all onPick={i => { if (!form.named.some(p => p.id === i.productId)) set({ named: [...form.named, { id: i.productId, name: i.name }] }) }} />
          {form.named.length > 0 && <ul className="chips">{form.named.map(p => <li key={p.id}><bdi>{p.name}</bdi><button type="button" aria-label={`${t('till.remove')}: ${p.name}`} onClick={() => set({ named: form.named.filter(x => x.id !== p.id) })}>{'\u00d7'}</button></li>)}</ul>}</>}</fieldset>
      <fieldset className="stack"><legend>{t('promos.when')}</legend><div className="grid2"><div className="field"><label htmlFor="promo-from">{t('coupons.from')}</label><input id="promo-from" type="date" value={form.startsOn} onChange={e => set({ startsOn: e.target.value })} /></div><div className="field"><label htmlFor="promo-to">{t('coupons.to')}</label><input id="promo-to" type="date" min={form.startsOn || undefined} value={form.endsOn} onChange={e => set({ endsOn: e.target.value })} /></div>
          <div className="field"><label htmlFor="promo-hour">{t('promos.hour.from')}</label><input id="promo-hour" type="time" value={form.from} onChange={e => set({ from: e.target.value })} /></div><div className="field"><label htmlFor="promo-until">{t('promos.hour.to')}</label><input id="promo-until" type="time" value={form.to} onChange={e => set({ to: e.target.value })} /></div></div>
        <div className="row">{days.map((name, i) => <label key={name} className="tick"><input type="checkbox" checked={(form.days & (1 << i)) !== 0} onChange={() => set({ days: form.days ^ (1 << i) })} /><span>{name}</span></label>)}</div></fieldset>
      <label className="tick"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('promos.active')}</span></label>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !form.percent}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
