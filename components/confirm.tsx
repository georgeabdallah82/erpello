'use client'
import { Dialog } from '@/components/dialog'
import { useI18n } from '@/lib/i18n/client'

export function Confirm({ title, body, action, main, busy, error, onYes, onClose }: { title: string; body: string; action: string; main?: boolean; busy?: boolean; error?: string; onYes: () => void; onClose: () => void }) {
  const { t } = useI18n()
  return <Dialog title={title} onClose={onClose}><p>{body}</p>{error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button type="button" className={main ? 'btn btn-main' : 'btn btn-danger'} disabled={busy} onClick={onYes}>{action}</button><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button></div></Dialog>
}
