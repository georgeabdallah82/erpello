'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Person = { id: string; name: string }
// Who makes the sale. Someone who stopped selling stays where they already are.
export function SellerSelect({ id, people, value, onPick, label }: { id: string; people: Person[]; value: string; onPick: (id: string) => void; label?: string }) {
  const { t } = useI18n()
  return <select id={id} aria-label={label} value={value} onChange={e => onPick(e.target.value)}><option value="">{t('people.nobody')}</option>{value && !people.some(p => p.id === value) && <option value={value}>{t('people.past')}</option>}{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
}
export function SellerField({ id, people, value, onPick }: { id: string; people: Person[]; value: string; onPick: (id: string) => void }) {
  const { t } = useI18n()
  return people.length || value ? <div className="field"><label htmlFor={id}>{t('people.one')}</label><SellerSelect id={id} people={people} value={value} onPick={onPick} /></div> : null
}
// Puts a finished sale or invoice under someone else.
export function SellerButton({ of, now, people }: { of: { orderId: string } | { invoiceId: string }; now: string; people: Person[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [chosen, setChosen] = useState<string | null>(null), [error, setError] = useState('')
  const save = async (e: React.FormEvent) => { e.preventDefault(); const res = await run('/api/admin/salespeople/credit', 'PATCH', { ...of, salespersonId: chosen }); if (res.ok) { setChosen(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className="btn btn-small" onClick={() => { setError(''); setChosen(now) }}>{t('people.change')}</button>
    {chosen !== null && <Dialog title={t('people.one')} onClose={() => setChosen(null)}><form className="stack" onSubmit={save}><SellerField id="seller" people={people} value={chosen} onPick={setChosen} /><p className="muted">{t('people.change.hint')}</p>{error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setChosen(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
