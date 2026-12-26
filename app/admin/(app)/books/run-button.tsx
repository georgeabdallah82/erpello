'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export function RunButton() {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null)
  const update = async () => { setSaid(null); const res = await run('/api/admin/books/run', 'POST', {}); if (res.ok) { setSaid({ text: t(res.data.entries ? 'books.updated' : 'books.nothingNew', { n: res.data.entries }) }); router.refresh() } else if (res.error) setSaid({ text: res.error, bad: true }) }
  return <div className="stack"><button type="button" className="btn btn-main" disabled={busy} onClick={update}>{t(busy ? 'books.running' : 'books.run')}</button>{said && <p className={said.bad ? 'note note-bad' : 'note note-ok'} role={said.bad ? 'alert' : 'status'}>{said.text}</p>}{confirm}</div>
}
