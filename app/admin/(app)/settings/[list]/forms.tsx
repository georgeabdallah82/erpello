'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Dialog } from '@/components/dialog'
import { MoneyInput, NumInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { EXEMPT, VAT, taxLabel, taxName, taxesToChoose, type ListKind, type TaxRow } from '@/lib/lists'
import type { ListRow } from '@/lib/lists-server'

type Form = { id: string; name: string; printName: string; percent: number | null; amount: number | null; price: number | null; taxId: string; always: boolean; active: boolean }
const from = (r?: ListRow): Form => ({ id: r?.id ?? '', name: r?.name ?? '', printName: r?.printName ?? '', percent: r?.bps ? r.bps / 100 : null, amount: r?.amount ?? null, price: r?.price ?? null, taxId: r?.taxId ?? VAT, always: r?.always ?? false, active: r?.active ?? true })
export function RowButton({ kind, row, taxes }: { kind: ListKind; row?: ListRow; taxes: TaxRow[] }) {
  const { t } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend(), [form, setForm] = useState<Form | null>(null), [error, setError] = useState(''), set = (next: Partial<Form>) => { setError(''); setForm(f => f && { ...f, ...next }) }
  const own = kind === 'taxes' && (row?.id === VAT || row?.id === EXEMPT), title = t(row ? 'common.edit' : `smallLists.add.${kind}`)
  const save = async (e: React.FormEvent) => { e.preventDefault(); const f = form!, res = await run(`/api/admin/lists/${kind}`, f.id ? 'PATCH' : 'POST', f); if (res.ok) { setForm(null); router.refresh() } else setError(res.error ?? '') }
  return <><button type="button" className={row ? 'btn btn-small' : 'btn btn-main'} aria-label={row ? `${t('common.edit')}: ${row.name ?? taxName(t, { id: row.id, name: null })}` : undefined} onClick={() => { setError(''); setForm(from(row)) }}>{title}</button>
    {form && <Dialog title={title} onClose={() => setForm(null)}><form className="stack" onSubmit={save}><div className="grid2">
      <div className="field"><label htmlFor="row-name">{t('common.name')}</label><input id="row-name" dir="auto" required={!own} minLength={2} maxLength={80} value={form.name} placeholder={own ? taxName(t, { id: form.id, name: null }) : undefined} onChange={e => set({ name: e.target.value })} /></div>
      {kind === 'taxes' && <><div className="field"><label htmlFor="row-print">{t('taxes.printName')}</label><input id="row-print" dir="auto" maxLength={80} value={form.printName} onChange={e => set({ printName: e.target.value })} /><small>{t(own ? 'taxes.printName.own' : 'taxes.printName.hint')}</small></div>
        <div className="field"><label htmlFor="row-percent">{t('smallLists.percent')}</label><NumInput id="row-percent" decimals value={form.percent} empty={0} disabled={form.id === EXEMPT} onValue={percent => set({ percent })} />{form.id === VAT && <small>{t('taxes.vat.hint')}</small>}</div></>}
      {kind === 'fees' && <><div className="field"><label htmlFor="row-amount">{t('fees.amount')}</label><MoneyInput id="row-amount" cents={form.amount} onCents={amount => set({ amount, percent: null })} /></div>
        <div className="field"><label htmlFor="row-percent">{t('fees.percent')}</label><NumInput id="row-percent" decimals value={form.percent} onValue={percent => set({ percent, amount: null })} /><small>{t('fees.percent.hint')}</small></div>
        <div className="field"><label htmlFor="row-tax">{t('import.col.tax')}</label><select id="row-tax" value={form.taxId} onChange={e => set({ taxId: e.target.value })}>{taxesToChoose(taxes, form.taxId).map(x => <option key={x.id} value={x.id}>{taxLabel(t, x)}</option>)}</select></div></>}
      {kind === 'delivery-types' && <div className="field"><label htmlFor="row-price">{t('deliveryTypes.price')}</label><MoneyInput id="row-price" cents={form.price} onCents={price => set({ price })} /><small>{t('deliveryTypes.price.hint')}</small></div>}</div>
      {kind === 'fees' && <label className="tick"><input type="checkbox" checked={form.always} onChange={e => set({ always: e.target.checked })} /><span>{t('fees.always.tick')}<small>{t('fees.always.hint')}</small></span></label>}
      {row && !own && <label className="tick"><input type="checkbox" checked={form.active} onChange={e => set({ active: e.target.checked })} /><span>{t('smallLists.on')}<small>{t('smallLists.on.hint')}</small></span></label>}
      {error && <p className="note note-bad" role="alert">{error}</p>}<div className="row"><button className="btn btn-main" disabled={busy}>{t('common.save')}</button><button type="button" className="btn" onClick={() => setForm(null)}>{t('common.cancel')}</button></div></form></Dialog>}{confirm}</>
}
