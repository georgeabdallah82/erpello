'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { DownloadButton } from '@/components/download-button'
import { useSend } from '@/components/use-send'
import type { MessageKey } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import type { SheetProblem } from '@/lib/price-sheet'

// A list to download, fill in and upload. The address answers GET with the file, and POST with { done, problems, more }.
export function SheetCard({ url, body, done }: { url: string; body: string; done: MessageKey }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null), [problems, setProblems] = useState<{ rows: SheetProblem[]; more: number } | null>(null), [round, setRound] = useState(0)
  const upload = async (file: File | undefined) => {
    if (!file) return
    setNote(null); setProblems(null)
    let data: Blob
    try { data = new Blob([await file.arrayBuffer()]) } catch { return setNote({ ok: false, text: t('import.err.unreadable') }) }
    const res = await run(url, 'POST', data); setRound(r => r + 1)
    if (!res.ok) { if (res.error) setNote({ ok: false, text: res.error }); return }
    if (!res.data.done) return setProblems({ rows: res.data.problems, more: res.data.more })
    setNote({ ok: true, text: t(done, res.data.done) }); router.refresh()
  }
  return <section className="card"><h2>{t('asks.sheet')}</h2><p>{body}</p><div className="row"><DownloadButton url={url} label={t('asks.sheet.download')} /></div>
    <div className="field"><label htmlFor="sheet">{t('asks.sheet.upload')}</label><input key={round} id="sheet" type="file" accept=".xlsx,.csv,text/csv" disabled={busy} onChange={e => void upload(e.target.files?.[0])} /></div>
    {note && <p className={note.ok ? 'note note-ok' : 'note note-bad'} role={note.ok ? 'status' : 'alert'}>{note.text}</p>}
    {problems && <div className="note note-bad" role="alert"><p>{t('asks.sheet.stop')}</p><ul>{problems.rows.map((p, i) => <li key={i}>{t('import.row')} {p.line}: {t(p.key, p.vars)}</li>)}</ul>{problems.more > 0 && <p>{t('takes.sheet.more', { count: problems.more })}</p>}</div>}{confirm}</section>
}
