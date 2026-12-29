'use client'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { ItemPicker } from '@/components/item-picker'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import type { TilePick } from '@/lib/till-screen-server'

type Screen = { categories: { id: string; name: string; hidden: boolean }[]; first: TilePick[]; hidden: TilePick[] }
const moved = <T,>(list: T[], at: number, by: number) => { const next = [...list], [x] = next.splice(at, 1); next.splice(at + by, 0, x); return next }
export function ScreenForm({ start }: { start: Screen }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState(start), [dirty, setDirty] = useState(false), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (next: Partial<Screen>) => { setForm(f => ({ ...f, ...next })); setDirty(true); setNote(null) }
  useLeaveGuard(dirty)
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run('/api/admin/till/screen', 'PUT', { categories: form.categories.map(({ id, hidden }) => ({ id, hidden })), first: form.first.map(p => p.id), hidden: form.hidden.map(p => p.id) }); if (res.ok) { setDirty(false); setNote({ ok: true, text: t('tillScreen.saved') }); router.refresh() } else if (res.error) setNote({ ok: false, text: res.error }) }
  const arrows = (name: string, at: number, of: number, move: (by: number) => void) => <><button type="button" className="btn btn-small" disabled={!at} aria-label={t('tillScreen.up', { name })} onClick={() => move(-1)}><ArrowUp size={16} aria-hidden="true" /></button><button type="button" className="btn btn-small" disabled={at === of - 1} aria-label={t('tillScreen.down', { name })} onClick={() => move(1)}><ArrowDown size={16} aria-hidden="true" /></button></>
  // A product is in one of the two lists at most.
  const pick = (to: 'first' | 'hidden') => (i: { productId: string; name: string; sku: string }) => { const other = to === 'first' ? 'hidden' : 'first'; if (!form[to].some(p => p.id === i.productId)) set({ [to]: [...form[to], { id: i.productId, name: i.name, sku: i.sku }], [other]: form[other].filter(p => p.id !== i.productId) }) }
  const products = (of: 'first' | 'hidden') => form[of].length > 0 && <div className="table-wrap"><table><tbody>{form[of].map((p, i) => <tr key={p.id}><td><bdi>{p.name}</bdi> <span className="muted ltr">{p.sku}</span></td><td className="actions">{of === 'first' && arrows(p.name, i, form.first.length, by => set({ first: moved(form.first, i, by) }))}<button type="button" className="btn btn-small btn-danger" aria-label={`${t('common.delete')}: ${p.name}`} onClick={() => set({ [of]: form[of].filter(x => x.id !== p.id) })}><X size={16} aria-hidden="true" /></button></td></tr>)}</tbody></table></div>
  const [open, setOpen] = useState<'first' | 'hidden' | null>(null), adding = (of: 'first' | 'hidden') => (open === of ? <ItemPicker all locationId="" onPick={pick(of)} /> : <div className="row"><button type="button" className="btn" onClick={() => setOpen(of)}>{t(of === 'first' ? 'tillScreen.first.add' : 'tillScreen.hidden.add')}</button></div>)
  return <form className="stack" onSubmit={save}>
    <section className="card"><h2>{t('page.categories')}</h2><p className="muted">{t('tillScreen.categories.hint')}</p>{form.categories.length ? <div className="table-wrap"><table><tbody>{form.categories.map((c, i) => <tr key={c.id}><td><bdi>{c.name}</bdi></td><td><label className="tick"><input type="checkbox" aria-label={`${t('tillScreen.show')}: ${c.name}`} checked={!c.hidden} onChange={e => set({ categories: form.categories.map(x => (x.id === c.id ? { ...x, hidden: !e.target.checked } : x)) })} /><span>{t('tillScreen.show')}</span></label></td><td className="actions">{arrows(c.name, i, form.categories.length, by => set({ categories: moved(form.categories, i, by) }))}</td></tr>)}</tbody></table></div> : <p>{t('tillScreen.categories.none')}</p>}</section>
    <section className="card"><h2>{t('tillScreen.first')}</h2><p className="muted">{t('tillScreen.first.hint')}</p>{products('first')}{adding('first')}</section>
    <section className="card"><h2>{t('tillScreen.hidden')}</h2><p className="muted">{t('tillScreen.hidden.hint')}</p>{products('hidden')}{adding('hidden')}</section>
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    <div className="row"><button className="btn btn-main" disabled={busy || !dirty}>{t(busy ? 'common.saving' : 'common.save')}</button></div>{confirm}</form>
}
