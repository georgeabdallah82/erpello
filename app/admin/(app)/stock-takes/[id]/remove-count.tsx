'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

export function RemoveCount({ takeId, lineId, name }: { takeId: string; lineId: string; name: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState('')
  return <><button type="button" className="btn btn-small btn-danger" disabled={busy} aria-label={`${t('takes.remove')}: ${name}`} onClick={async () => { const res = await run(`/api/admin/stock-takes/${takeId}`, 'PATCH', { action: 'remove', lineId }); if (res.ok) router.refresh(); else setError(res.error ?? '') }}>{t('takes.remove')}</button>{error && <p className="problem" role="alert">{error}</p>}{confirm}</>
}
