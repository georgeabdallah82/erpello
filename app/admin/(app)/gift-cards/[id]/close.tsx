'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { formatMoney } from '@/lib/money'

export function CloseCard({ id, left }: { id: string; left: number }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [reason, setReason] = useState<string | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); setError(''); const res = await run(`/api/admin/gift-cards/${id}`, 'PATCH', { reason, left }); if (res.ok) { setReason(null); router.refresh() } else { setError(res.error ?? ''); if (res.code === 'CHANGED') router.refresh() } }
  return <><button type="button" className="btn btn-danger" onClick={() => { setError(''); setReason('') }}>{t('gifts.close')}</button>
    {reason !== null && <Dialog title={t('gifts.close')} onClose={() => setReason(null)}><form className="stack" onSubmit={save}><p>{t('gifts.close.hint', { amount: formatMoney(left, locale) })}</p><div className="field"><label htmlFor="close-reason">{t('bills.why')}</label><input id="close-reason" dir="auto" required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></div>
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-danger" disabled={busy}>{t('gifts.close')}</button><button type="button" className="btn" onClick={() => setReason(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
