'use client'
import { useEffect } from 'react'
import { useI18n } from '@/lib/i18n/client'

// Asks before a page with unsaved changes is left: a link, a reload or closing the tab.
export function useLeaveGuard(dirty: boolean) {
  const { t } = useI18n()
  useEffect(() => {
    if (!dirty) return
    const unload = (e: BeforeUnloadEvent) => e.preventDefault()
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href]')
      if (link && !link.getAttribute('target') && !e.metaKey && !e.ctrlKey && !window.confirm(t('common.leave'))) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('beforeunload', unload); document.addEventListener('click', click, true)
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true) }
  }, [dirty, t])
}
