'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Confirm } from '@/components/confirm'
import { CopyButton } from '@/components/copy-button'
import { NumInput, QtyInput } from '@/components/num-input'
import { Serials } from '@/components/serials'
import { useLeaveGuard } from '@/components/use-leave-guard'
import { useFeature } from '@/components/features'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { addUp, anySum, qty, sumText } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { nextShare, packText } from '@/lib/packs'

export type OrderLine = { id: string; name: string; size: string | null; sku: string; ordered: number; received: number; total: number; packName: string | null; packSize: number | null; measure: string; numbered: boolean }
type Line = OrderLine & { now: number | null; lot: string; expiresOn: string; codes: string[] }
type Ask = 'receive' | 'finish' | 'reopen' | 'cancel'
// What can be done with an order once it is placed: receive it, finish it, or take it back.
export function PlacedOrder({ id, updatedAt, lines: ordered, today, place }: { id: string; updatedAt: string; lines: OrderLine[]; today: string; place: string }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), started = ordered.some(l => l.received > 0)
  // What arrived starts as everything still to come.
  const [lines, setLines] = useState<Line[]>(() => ordered.filter(l => l.received < l.ordered).map(l => ({ ...l, now: l.ordered - l.received, lot: '', expiresOn: '', codes: [] })))
  const hasBatches = useFeature('batches')
  const [receivedOn, setReceivedOn] = useState(today), [reference, setReference] = useState(''), [lots, setLots] = useState(false), [dirty, setDirty] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState<Ask | null>(null)
  useLeaveGuard(dirty)
  const set = (l: Line, next: Partial<Line>) => { setDirty(true); setError(''); setLines(all => all.map(x => (x.id === l.id ? { ...x, ...next } : x))) }
  const act = async (action: Ask) => {
    setAsk(null); setError('')
    const body = action === 'receive' ? { receivedOn, reference, lines: lines.map(l => ({ id: l.id, quantity: l.now, serials: l.codes, ...(lots ? { lot: l.lot, expiresOn: l.expiresOn } : {}) })) } : {}
    const res = await run(`/api/admin/purchase-orders/${id}`, 'PATCH', { action, seen: updatedAt, ...body })
    if (res.ok) { setDirty(false); router.refresh() } else setError(res.error ?? '')
  }
  const coming = addUp(lines.map(l => ({ n: l.now ?? 0, measure: l.measure }))), value = lines.reduce((n, l) => n + nextShare(l.total, l.received, Math.min(l.now ?? 0, l.ordered - l.received), l.ordered), 0), missing = addUp(ordered.map(l => ({ n: l.ordered - l.received, measure: l.measure })))
  const TEXT: Record<Ask, { title: string; body: string }> = { receive: { title: t('transfers.receive'), body: t('purchases.receive.body', { count: sumText(t, coming, true), value: formatMoney(value, locale), place }) }, finish: { title: t('purchases.finish'), body: t('purchases.finish.body', { count: sumText(t, missing, true) }) }, reopen: { title: t('purchases.reopen'), body: t('purchases.reopen.body') }, cancel: { title: t('purchases.cancel'), body: t('purchases.cancel.body') } }
  return <section className="card" id="receive"><h2>{t('purchases.receive')}</h2><p>{t('purchases.receive.how')}</p>
    <div className="grid2"><div className="field"><label htmlFor="received-on">{t('batches.receivedOn')}</label><input id="received-on" type="date" max={today} value={receivedOn} onChange={e => setReceivedOn(e.target.value)} /></div><div className="field"><label htmlFor="reference">{t('purchases.reference')}</label><input id="reference" dir="auto" maxLength={60} value={reference} onChange={e => { setDirty(true); setReference(e.target.value) }} /></div></div>
    {hasBatches && <label className="tick"><input type="checkbox" checked={lots} onChange={e => setLots(e.target.checked)} /><span>{t('purchases.lots')}<small>{t('purchases.lots.hint')}</small></span></label>}
    <div className="table-wrap inputs"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('purchases.toCome')}</th><th className="num">{t('purchases.now')}</th>{lots && <><th>{t('batches.lot')}</th><th>{t('batches.expires')}</th></>}</tr></thead><tbody>{lines.map(l => { const name = [l.name, l.size].filter(Boolean).join(', '); return <tr key={l.id}>
      <td><bdi>{l.name}</bdi>{l.size && <span className="muted"> · <bdi>{l.size}</bdi></span>}<div className="muted"><span className="ltr">{l.sku}</span></div>{l.numbered && (l.now ?? 0) > 0 && <Serials name={name} need={l.now!} value={l.codes} onChange={codes => set(l, { codes })} />}</td><td className="num"><bdi className="packed">{packText(l.ordered - l.received, l, t)}</bdi></td>
      <td className="num">{l.packSize ? <Packed line={l} name={name} onPieces={now => set(l, { now })} /> : <QtyInput measure={l.measure} aria-label={`${t('purchases.now')}: ${name}`} value={l.now} empty={0} onValue={now => set(l, { now })} />}</td>
      {lots && <><td><input aria-label={`${t('batches.lot')}: ${name}`} dir="auto" maxLength={60} value={l.lot} onChange={e => set(l, { lot: e.target.value })} /></td><td><input type="date" aria-label={`${t('batches.expires')}: ${name}`} value={l.expiresOn} onChange={e => set(l, { expiresOn: e.target.value })} /></td></>}</tr> })}</tbody></table></div>
    {error && <p className="note note-bad" role="alert">{error}</p>}
    <div className="row"><button type="button" className="btn btn-main" disabled={busy || !anySum(coming)} onClick={() => setAsk('receive')}>{t('transfers.receive')}</button>
      {started ? <button type="button" className="btn" disabled={busy} onClick={() => setAsk('finish')}>{t('purchases.finish')}</button> : <><button type="button" className="btn" disabled={busy} onClick={() => setAsk('reopen')}>{t('purchases.reopen')}</button><button type="button" className="btn btn-danger" disabled={busy} onClick={() => setAsk('cancel')}>{t('purchases.cancel')}</button></>}</div>
    {ask && <Confirm main={ask !== 'cancel'} title={TEXT[ask].title} body={TEXT[ask].body} action={TEXT[ask].title} busy={busy} onYes={() => act(ask)} onClose={() => setAsk(null)} />}{confirm}
  </section>
}
// Bought in packs, so counted in packs, and any loose pieces beside them.
function Packed({ line, name, onPieces }: { line: Line; name: string; onPieces: (pieces: number) => void }) {
  const { t } = useI18n(), size = line.packSize!, now = line.now ?? 0, [packs, setPacks] = useState(Math.floor(now / size)), [loose, setLoose] = useState(now % size)
  return <div className="pack-count"><span>{t('packs.of', { name: line.packName!, size: qty(t, size, line.measure) })}</span><NumInput aria-label={`${t('purchases.now')}: ${name}`} value={packs} empty={0} onValue={n => { setPacks(n ?? 0); onPieces((n ?? 0) * size + loose) }} />
    <span>{t('packs.loosePieces')}</span><QtyInput measure={line.measure} aria-label={`${t('packs.loosePieces')}: ${name}`} value={loose} empty={0} onValue={n => { setLoose(n ?? 0); onPieces(packs * size + (n ?? 0)) }} /></div>
}
// The order as the supplier gets it, on paper or as a message. Erpello sends nothing by itself.
export function SendOrder({ message, whatsapp, email, subject, children }: { message: string; whatsapp: string; email: string; subject: string; children: React.ReactNode }) {
  const { t } = useI18n(), [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const text = encodeURIComponent(message)
  return <><button type="button" className="btn" onClick={() => window.print()}>{t('purchases.print')}</button>
    {whatsapp && <a className="btn" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${whatsapp}?text=${text}`}>{'WhatsApp'}</a>}{email && <a className="btn" target="_blank" rel="noopener noreferrer" href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${text}`}>{t('common.email')}</a>}<CopyButton text={message} />{!whatsapp && <span className="muted">{t('purchases.noPhone')}</span>}
    {ready && createPortal(<div className="print-sheet">{children}</div>, document.body)}</>
}
