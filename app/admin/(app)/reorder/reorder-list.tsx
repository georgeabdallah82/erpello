'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { QtyInput } from '@/components/num-input'
import { useSend } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { per, qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { worth } from '@/lib/packs'
import type { ReorderRow } from '@/lib/reorder'

type Row = ReorderRow & { buy: number | null }
const key = (r: { productId: string; variantId: string | null }) => `${r.productId}:${r.variantId ?? ''}`
export function ReorderList({ rows: start, place, canOrder }: { rows: ReorderRow[]; place: string; canOrder: boolean }) {
  const { t, locale } = useI18n(), router = useRouter(), { run, busy, confirm } = useSend()
  const [rows, setRows] = useState<Row[]>(() => start.map(r => ({ ...r, buy: r.suggested }))), [error, setError] = useState('')
  const suppliers = [...new Set(rows.map(r => r.supplier))].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
  const order = async (wanted: Row[]) => {
    setError('')
    const lines = wanted.filter(r => r.buy).map(r => ({ productId: r.productId, variantId: r.variantId, measure: r.measure, quantity: r.buy, coming: r.coming })), res = await run('/api/admin/purchase-orders', 'POST', { action: 'reorder', lines })
    if (!res.ok) return setError(res.error ?? '')
    router.push(res.data.orders.length === 1 ? `/admin/purchase-orders/${res.data.orders[0].id}` : '/admin/purchase-orders?status=DRAFT')
  }
  const some = (list: Row[]) => list.some(r => r.buy), total = (list: Row[]) => list.reduce((n, r) => n + worth(r.buy ?? 0, r.cost ?? 0, r.measure), 0)
  return <>{canOrder && <div className="row"><button type="button" className="btn btn-main" disabled={busy || !some(rows)} onClick={() => order(rows)}>{t('reorder.draftAll')}</button><span className="muted">{t('reorder.draftAll.hint', { place })}</span></div>}
    {error && <p className="note note-bad" role="alert">{error}</p>}
    {suppliers.map(s => { const mine = rows.filter(r => r.supplier === s); return <section key={s ?? ''} className="card"><div className="row spread"><h2>{s ? <bdi>{s}</bdi> : t('purchases.noSupplier')}</h2><div className="row"><span className="muted">{t('reorder.about', { total: formatMoney(total(mine), locale) })}</span>{canOrder && suppliers.length > 1 && <button type="button" className="btn btn-small" aria-label={`${t('reorder.draft')}: ${s ?? t('purchases.noSupplier')}`} disabled={busy || !some(mine)} onClick={() => order(mine)}>{t('reorder.draft')}</button>}</div></div>
      <div className="table-wrap inputs"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('stock.free')}</th><th className="num">{t('reorder.coming')}</th><th className="num">{t('reorder.sold')}</th><th>{t('reorder.lasts')}</th><th className="num">{t('purchases.unitCost')}</th><th className="num">{t('reorder.buy')}</th></tr></thead><tbody>{mine.map(r => <tr key={key(r)}>
        <td><Link href={`/admin/stock/${r.productId}`}><bdi>{r.name}</bdi></Link>{r.size && <span className="muted"> · <bdi>{r.size}</bdi></span>}<div className="muted"><span className="ltr">{r.sku}</span></div></td><td className="num"><span className="ltr">{qty(t, r.free, r.measure)}</span></td><td className="num">{qty(t, r.coming, r.measure)}</td><td className="num"><span className="ltr">{qty(t, r.sold, r.measure)}</span></td>
        <td>{r.free <= 0 ? <span className="pill pill-bad">{t('stock.state.out')}</span> : r.daysLeft === null ? <span className="pill pill-wait">{t('stock.state.low')}</span> : t('reorder.daysLeft', { count: r.daysLeft })}</td><td className="num">{r.cost === null ? '–' : formatMoney(r.cost, locale)}{r.cost !== null && r.measure !== 'PIECE' && <div className="muted">{per(t, r.measure)}</div>}</td>
        <td className="num">{canOrder ? <QtyInput measure={r.measure} aria-label={`${t('reorder.buy')}: ${[r.name, r.size].filter(Boolean).join(', ')}`} value={r.buy} empty={0} onValue={buy => setRows(all => all.map(x => (key(x) === key(r) ? { ...x, buy } : x)))} /> : qty(t, r.suggested, r.measure)}</td></tr>)}</tbody></table></div></section> })}
    {confirm}</>
}
