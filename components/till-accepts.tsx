'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

// Whether the till takes discount codes, or gift cards. Off until the company turns it on.
export function TillAccepts({ what, on }: { what: 'codes' | 'giftCards'; on: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [error, setError] = useState('')
  const save = async (next: boolean) => { setError(''); const res = await run('/api/admin/till/accepts', 'PATCH', { what, on: next }); if (res.ok) router.refresh(); else setError(res.error ?? '') }
  return <div className="card stack"><label className="tick"><input type="checkbox" checked={on} disabled={busy} onChange={e => void save(e.target.checked)} /><span>{t(what === 'codes' ? 'coupons.accept' : 'gifts.accept')}</span></label>{error && <p className="note note-bad" role="alert">{error}</p>}{confirm}</div>
}
