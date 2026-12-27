'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

// A customer says they paid: the gateway is asked now.
export function CheckPayment({ invoice, gatewayRef }: { invoice: string; gatewayRef: string }) {
  const { t } = useI18n(), router = useRouter(), { run, busy } = useSend(), [error, setError] = useState('')
  return <><button type="button" className="btn btn-small" disabled={busy} aria-label={`${t('online.check')}: ${gatewayRef}`} onClick={async () => { setError(''); const res = await run(`/api/admin/invoices/${invoice}`, 'PATCH', { action: 'checkPayment', ref: gatewayRef }); if (res.ok) router.refresh(); else setError(res.error ?? '') }}>{t('online.check')}</button>{error && <p className="bad" role="alert">{error}</p>}</>
}
