'use client'
import { useState } from 'react'
import { useI18n } from '@/lib/i18n/client'
export function CopyButton({ text }: { text: string }) {
  const { t } = useI18n(), [done, setDone] = useState(false)
  return <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true), () => setDone(false))}><span aria-live="polite">{t(done ? 'common.copied' : 'common.copy')}</span></button>
}
