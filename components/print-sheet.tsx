'use client'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n/client'

// A document that shows only on paper, and the button that prints it. `only`: one of several on a page; it is there just while
// it prints, and then alone.
export function PrintSheet({ children, label, only }: { children: React.ReactNode; label?: string; only?: boolean }) {
  const { t } = useI18n(), [ready, setReady] = useState(false)
  useEffect(() => { if (!only) setReady(true) }, [only])
  useEffect(() => { if (!only || !ready) return; const end = () => setReady(false); window.addEventListener('afterprint', end); window.print(); return () => window.removeEventListener('afterprint', end) }, [only, ready])
  return <><button type="button" className={only ? 'btn btn-small' : 'btn'} onClick={() => (only ? setReady(true) : window.print())}>{label ?? t('purchases.print')}</button>{ready && createPortal(<div className={only ? 'print-sheet only' : 'print-sheet'}>{children}</div>, document.body)}</>
}
