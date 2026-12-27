'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import type { MessageKey } from '@/lib/i18n'
import type { LinkState } from '@/lib/links-server'

// A record's private link: copied, sent by WhatsApp, turned off, or replaced. Erpello sends nothing by itself.
// `message`: in the reader's language, with LINK where the address goes.
export function LinkButton({ link, message, whatsapp, name, small }: { link: LinkState; message: string; whatsapp: string; name?: string; small?: boolean }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [at, setAt] = useState<{ origin: string; link: LinkState } | null>(null), [error, setError] = useState(''), [sure, setSure] = useState(false)
  const change = async (action: string) => { setError(''); const res = await run('/api/admin/links', 'PATCH', { kind: link.kind, id: link.id, action }); setSure(false); if (res.ok) { setAt(now => now && { ...now, link: res.data }); router.refresh() } else setError(res.error ?? '') }
  const url = at ? at.origin + at.link.path : ''
  return <><button type="button" className={small ? 'btn btn-small' : 'btn'} aria-label={name ? `${t('share.button')}: ${name}` : undefined} onClick={() => { setError(''); setSure(false); setAt({ origin: window.location.origin, link }) }}>{t('share.button')}</button>
    {at && <Dialog title={t('share.title')} onClose={() => setAt(null)}><p>{t(`share.${link.kind}` as MessageKey)}</p>
      {at.link.on ? <><div className="field"><label htmlFor="share-url">{t('share.link')}</label><input id="share-url" className="ltr" readOnly value={url} onFocus={e => e.target.select()} /></div>
          <div className="row"><CopyButton text={url} />{whatsapp && <a className="btn btn-main" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(message.replace('LINK', url))}`}>{'WhatsApp'}</a>}</div></> : <p className="note">{t('share.off')}</p>}
      {sure && <p className="note">{t('share.renew.body')}</p>}{error && <p className="note note-bad" role="alert">{error}</p>}
      <div className="row">{sure ? <button type="button" className="btn btn-danger" disabled={busy} onClick={() => change('renew')}>{t('share.renew.yes')}</button> : <><button type="button" className="btn" disabled={busy} onClick={() => change(at.link.on ? 'off' : 'on')}>{t(at.link.on ? 'share.turnOff' : 'share.turnOn')}</button><button type="button" className="btn" disabled={busy} onClick={() => setSure(true)}>{t('share.renew')}</button></>}<button type="button" className="btn" onClick={() => setAt(null)}>{t('common.close')}</button></div></Dialog>}{confirm}</>
}
