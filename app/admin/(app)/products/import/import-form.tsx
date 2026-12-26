'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'
import type { Action, Entry, Options, Shown } from '@/lib/product-sheet'

type Answer = { entries: Entry[]; summary: Record<Action, number>; ignored: string[]; stock: boolean; newCategories: string[]; stamp: string }
const PILL: Record<Action, string> = { problem: 'pill pill-bad', create: 'pill pill-ok', update: 'pill pill-wait', same: 'pill', skip: 'pill' }
const ACTIONS = Object.keys(PILL) as Action[], SHOWN = 200

export function ImportForm({ canAddCategories }: { canAddCategories: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [file, setFile] = useState<Blob | null>(null), [round, setRound] = useState(0), [options, setOptions] = useState<Options>({ mode: 'all', asDraft: true, newCategories: false })
  const [answer, setAnswer] = useState<Answer | null>(null), [only, setOnly] = useState<Action | ''>(''), [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const url = (o: Options, stamp?: string) => `/api/admin/products/import?${new URLSearchParams({ mode: o.mode, draft: o.asDraft ? '1' : '0', categories: o.newCategories ? '1' : '0', ...(stamp ? { stamp } : {}) })}`
  const check = async (data: Blob, o: Options) => {
    setNote(null); setAnswer(null)
    const res = await run(url(o), 'POST', data)
    if (!res.ok) return setNote(res.error ? { ok: false, text: res.error } : null)
    setAnswer(res.data); setOnly(res.data.summary.problem ? 'problem' : '')
  }
  const choose = async (picked: File | undefined) => {
    if (!picked) return
    // Kept as it is now, so a change to the file on the computer can't slip in between looking and saving.
    let data: Blob
    try { data = new Blob([await picked.arrayBuffer()]) } catch { setFile(null); setAnswer(null); return setNote({ ok: false, text: t('import.err.unreadable') }) }
    setFile(data); await check(data, options)
  }
  const change = (next: Partial<Options>) => { const o = { ...options, ...next }; setOptions(o); if (file) void check(file, o) }
  const clear = () => { setAnswer(null); setFile(null); setRound(n => n + 1) }
  const save = async () => {
    const res = await run(url(options, answer!.stamp), 'POST', file!)
    if (!res.ok) { if (!res.error) return; if (res.status === 409 || res.status === 422) await check(file!, options); return setNote({ ok: false, text: res.error }) }
    clear(); setNote({ ok: true, text: t('import.done', res.data) }); router.refresh()
  }
  const show = (v: Shown) => (v === null ? <span className="muted">{t('common.none')}</span> : typeof v === 'string' ? <bdi>{v}</bdi> : 'cents' in v ? <span className="ltr">{formatMoney(v.cents, locale)}</span> : t(v.key))
  const tick = (id: string, checked: boolean, label: string, hint: string, on: (v: boolean) => void) => <label className="tick" htmlFor={id}><input id={id} type="checkbox" disabled={busy} checked={checked} onChange={e => on(e.target.checked)} /><span>{label}<small>{hint}</small></span></label>
  const rows = answer?.entries.filter(e => !only || e.action === only) ?? [], work = answer ? answer.summary.create + answer.summary.update : 0
  return <><section className="card stack"><h2>{t('import.import')}</h2>
      <div className="field"><label htmlFor="file">{t('import.file')}</label><input id="file" type="file" accept=".xlsx,.csv,text/csv" disabled={busy} key={round} onClick={e => { e.currentTarget.value = '' }} onChange={e => void choose(e.target.files?.[0])} /><small>{t('import.file.hint')}</small></div>
      <div className="field"><label htmlFor="mode">{t('import.mode')}</label><select id="mode" disabled={busy} value={options.mode} onChange={e => change({ mode: e.target.value as Options['mode'] })}>{(['all', 'new', 'update'] as const).map(m => <option key={m} value={m}>{t(`import.mode.${m}`)}</option>)}</select></div>
      {tick('draft', options.asDraft, t('import.draft'), t('import.draft.hint'), asDraft => change({ asDraft }))}
      {canAddCategories && tick('new-categories', options.newCategories, t('import.categories'), t('import.categories.hint'), newCategories => change({ newCategories }))}
    </section>
    {busy && <p role="status">{t(answer ? 'import.saving' : 'import.checking')}</p>}
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {answer && <section className="stack" aria-label={t('import.result')}><h2>{t('import.result')}</h2>
      {answer.summary.problem > 0 && <p className="note note-bad">{t('import.stop')}</p>}
      {answer.stock && <p className="note">{t('import.note.stock')}</p>}
      {answer.ignored.length > 0 && <p className="note">{t('import.ignored', { names: answer.ignored.join(', ') })}</p>}
      {answer.newCategories.length > 0 && <p className="note">{t('import.newCategories', { names: answer.newCategories.join(', ') })}</p>}
      <div className="row" role="group" aria-label={t('common.status')}>{(['', ...ACTIONS.filter(a => answer.summary[a])] as const).map(a => <button key={a} type="button" className="btn btn-small" aria-pressed={only === a} onClick={() => setOnly(a)}>{t(a ? `import.action.${a}` : 'common.all')} <span className="muted">{a ? answer.summary[a] : answer.entries.length}</span></button>)}</div>
      <div className="table-wrap"><table><thead><tr><th className="num">{t('import.row')}</th><th>{t('products.product')}</th><th>{t('common.status')}</th><th>{t('import.changes')}</th></tr></thead><tbody>{rows.slice(0, SHOWN).map(e => <tr key={e.line}>
        <td className="num">{e.line}</td><td><bdi>{e.name}</bdi>{e.variant && <span className="muted">{' · '}<bdi>{e.variant}</bdi></span>}<div className="muted"><span className="ltr">{e.sku}</span></div></td><td><span className={PILL[e.action]}>{t(`import.action.${e.action}`)}</span></td>
        <td>{e.problems.map((p, i) => <div key={i} className="problem">{t(p.key, p.vars)}</div>)}{e.changes.map((c, i) => <div key={i}>{t(c.label, c.vars)}: {e.action === 'update' && <>{show(c.from)} <span aria-hidden="true">{locale === 'ar' ? '←' : '→'}</span> </>}<strong>{show(c.to)}</strong></div>)}{e.notes.map((p, i) => <div key={i} className="muted">{t(p.key, p.vars)}</div>)}</td></tr>)}</tbody></table></div>
      {rows.length > SHOWN && <p className="muted">{t('import.more', { shown: SHOWN, count: rows.length })}</p>}
      {!answer.summary.problem && (work ? <><p>{t('import.ready')}</p><div className="row"><button type="button" className="btn btn-main" disabled={busy} onClick={save}>{t('import.save', { count: work })}</button><button type="button" className="btn" disabled={busy} onClick={clear}>{t('common.cancel')}</button></div></> : <p className="card">{t('import.err.nothing')}</p>)}
    </section>}
    {confirm}
  </>
}
