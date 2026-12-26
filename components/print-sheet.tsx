'use client'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n/client'

// A document that shows only on paper, and the button that prints it.
export function PrintSheet({ children }: { children: React.ReactNode }) {
  const { t } = useI18n(), [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return <><button type="button" className="btn" onClick={() => window.print()}>{t('purchases.print')}</button>{ready && createPortal(<div className="print-sheet">{children}</div>, document.body)}</>
}
