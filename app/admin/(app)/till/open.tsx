'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'

type Register = { id: string; name: string; location: string; openBy: string | null }
// The drawer is counted before the first sale.
export function OpenTill({ registers, rate }: { registers: Register[]; rate: number | null }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), free = registers.filter(r => r.openBy === null)
  const [form, setForm] = useState({ clientRef: '', registerId: free[0]?.id ?? '', usd: 0, lbp: 0 }), [error, setError] = useState('')
  const open = async (e: React.FormEvent) => {
    e.preventDefault(); const clientRef = form.clientRef || crypto.randomUUID(); setForm({ ...form, clientRef }); setError('')
    const res = await run('/api/admin/till/shifts', 'POST', { ...form, clientRef }); if (res.ok) router.refresh(); else setError(res.error ?? '')
  }
  return <form className="card stack" onSubmit={open}><h2>{t('till.open')}</h2><p>{t('till.open.hint')}</p>
    <div className="grid2"><div className="field"><label htmlFor="till-register">{t('till.register')}</label><select id="till-register" required value={form.registerId} onChange={e => setForm({ ...form, registerId: e.target.value })}>{registers.map(r => <option key={r.id} value={r.id} disabled={r.openBy !== null}>{r.openBy === null ? `${r.name} · ${r.location}` : t('till.openBy', { register: r.name, name: r.openBy })}</option>)}</select></div>
      <div className="field"><label htmlFor="till-usd">{t('till.inDollars')}</label><MoneyInput id="till-usd" cents={form.usd} empty={0} onCents={n => setForm({ ...form, usd: n ?? 0 })} /></div>
      <div className="field"><label htmlFor="till-lbp">{t('till.inPounds')}</label><NumInput id="till-lbp" disabled={!rate} value={form.lbp} empty={0} onValue={n => setForm({ ...form, lbp: n ?? 0 })} /><small>{rate ? t('till.rateNow', { rate: rate.toLocaleString('en-US') }) : t('till.err.noRate')}</small></div></div>
    {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy || !form.registerId}>{t('till.open')}</button></div>{confirm}</form>
}
