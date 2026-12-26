'use client'
import { useState } from 'react'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

// Downloads a file from the server; if it can't be made, says why instead of opening a page with an error.
export function DownloadButton({ url, label }: { url: string; label: string }) {
  const { t } = useI18n(), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const get = async () => {
    setBusy(true); setError('')
    try {
      const res = await fetch(url, { headers: shownCompany() })
      if (!res.ok) setError((await res.json().catch(() => ({}))).error || t('error.generic'))
      else {
        const link = document.createElement('a'), href = URL.createObjectURL(await res.blob())
        link.href = href; link.download = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'erpello.xlsx'
        link.click(); setTimeout(() => URL.revokeObjectURL(href), 10_000)
      }
    } catch { setError(t('error.network')) }
    setBusy(false)
  }
  return <><button type="button" className="btn" disabled={busy} onClick={get}>{label}</button>{error && <p className="note note-bad" role="alert">{error}</p>}</>
}
