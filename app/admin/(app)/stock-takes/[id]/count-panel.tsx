'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Confirm } from '@/components/confirm'
import { DownloadButton } from '@/components/download-button'
import { ItemPicker } from '@/components/item-picker'
import { QtyInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty, scaleOf } from '@/lib/measures'
import type { Found } from '@/lib/stock-list'
import type { SheetProblem } from '@/lib/stock-takes'

export function CountPanel({ id, locationId, counted, changed }: { id: string; locationId: string; counted: number; changed: number }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [item, setItem] = useState<Found | null>(null), [n, setN] = useState<number | null>(null), [boxes, setBoxes] = useState<number | null>(null), [round, setRound] = useState(0)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [problems, setProblems] = useState<{ rows: SheetProblem[]; more: number } | null>(null), [ask, setAsk] = useState<'post' | 'cancel' | null>(null)
  // Scan, type the number, Enter, scan: the cursor goes to the next box once it is there and can be typed in.
  const next = useRef('')
  useEffect(() => { if (next.current && !busy) { document.getElementById(next.current)?.focus(); next.current = '' } }, [item, busy])
  const url = `/api/admin/stock-takes/${id}`, fail = (text?: string) => setNote(text ? { ok: false, text } : null)
  const change = async (body: object) => { setAsk(null); setNote(null); const res = await run(url, 'PATCH', body); if (!res.ok) { fail(res.error); return false } router.refresh(); return true }
  // A scanned box is counted in boxes, with what is loose beside them.
  const pack = item?.pack, total = pack ? (boxes ?? 0) * pack.size + (n ?? 0) : n
  const count = async () => {
    const { productId, variantId, name, size, measure } = item!
    if (await change({ action: 'count', productId, variantId, measure, counted: total })) { setNote({ ok: true, text: t('takes.saved', { name: size ? `${name} (${size})` : name, count: qty(t, total!, measure) }) }); setItem(null); next.current = 'find-item' }
  }
  const upload = async (file: File | undefined) => {
    if (!file) return
    setNote(null); setProblems(null)
    let data: Blob
    try { data = new Blob([await file.arrayBuffer()]) } catch { return fail(t('import.err.unreadable')) }
    const res = await run(`${url}/sheet`, 'POST', data); setRound(r => r + 1)
    if (!res.ok) return fail(res.error)
    if (res.data.problems.length) return setProblems({ rows: res.data.problems, more: res.data.more })
    setNote({ ok: true, text: t('takes.fromFile', { count: res.data.saved }) }); router.refresh()
  }
  return <><section className="card"><h2>{t('takes.count')}</h2>
      <ItemPicker locationId={locationId} disabled={busy} onPick={i => { setItem(i); setN(null); setBoxes(null); setNote(null); next.current = 'counted' }} />
      {item && <form className="stack" onSubmit={e => { e.preventDefault(); void count() }}>{pack && <><p>{t('takes.howMany', { name: item.size ? `${item.name} (${item.size})` : item.name })}</p><div className="field"><label htmlFor="counted">{t('packs.of', { name: pack.name, size: qty(t, pack.size, item.measure) })}</label><QtyInput measure="PIECE" id="counted" required value={boxes} onValue={setBoxes} /></div></>}
        <div className="field"><label htmlFor={pack ? 'loose' : 'counted'}>{pack ? t(item.measure === 'PIECE' ? 'packs.loosePieces' : 'codes.loose', { unit: item.measure === 'PIECE' ? '' : t(`measure.${item.measure}`) }) : t('takes.howMany', { name: item.size ? `${item.name} (${item.size})` : item.name })}</label><QtyInput measure={item.measure} id={pack ? 'loose' : 'counted'} required={!pack} value={n} onValue={setN} />{pack && <small><strong>{t('codes.total', { count: qty(t, total ?? 0, item.measure) })}</strong></small>}<small>{t('takes.systemShows', { count: qty(t, item.onHand, item.measure) })}{scaleOf(item.measure) !== 1 && <> {t('measure.weights')}</>}</small></div>
        <div className="row"><button className="btn btn-main" disabled={busy}>{t('takes.saveCount')}</button><button type="button" className="btn" onClick={() => setItem(null)}>{t('common.cancel')}</button></div></form>}
      {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    </section>
    <section className="card"><h2>{t('takes.sheet')}</h2><p>{t('takes.sheet.body')}</p><div className="row"><DownloadButton url={`${url}/sheet`} label={t('takes.sheet.download')} /></div>
      <div className="field"><label htmlFor="sheet">{t('takes.sheet.upload')}</label><input key={round} id="sheet" type="file" accept=".xlsx,.csv,text/csv" disabled={busy} onChange={e => void upload(e.target.files?.[0])} /></div>
      {problems && <div className="note note-bad" role="alert"><p>{t('takes.sheet.stop')}</p><ul>{problems.rows.map((p, i) => <li key={i}>{t('import.row')} {p.line}: {t(p.key, p.vars)}</li>)}</ul>{problems.more > 0 && <p>{t('takes.sheet.more', { count: problems.more })}</p>}</div>}
    </section>
    <div className="row"><button type="button" className="btn btn-main" disabled={busy || !counted} onClick={() => setAsk('post')}>{t('takes.post')}</button><button type="button" className="btn btn-danger" disabled={busy} onClick={() => setAsk('cancel')}>{t('takes.cancel')}</button></div>
    {ask === 'post' && <Confirm title={t('takes.post')} body={t('takes.post.body', { count: changed })} action={t('takes.post')} busy={busy} onYes={() => change({ action: 'post' })} onClose={() => setAsk(null)} />}
    {ask === 'cancel' && <Confirm title={t('takes.cancel')} body={t('takes.cancel.body')} action={t('takes.cancel')} busy={busy} onYes={() => change({ action: 'cancel' })} onClose={() => setAsk(null)} />}
    {confirm}</>
}
