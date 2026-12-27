'use client'
import { useState } from 'react'
import { ItemPicker } from '@/components/item-picker'
import { shownCompany } from '@/components/use-send'
import { useI18n } from '@/lib/i18n/client'
import { qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Priced } from '@/lib/price-lists'
import type { Found } from '@/lib/stock-list'

// Pick an item, see what this customer pays for it.
export function PriceCheck({ customerId }: { customerId: string }) {
  const { t, locale } = useI18n(), [item, setItem] = useState<Priced | null>(null), [error, setError] = useState(''), money = (n: number) => formatMoney(n, locale)
  const pick = async (i: Found) => {
    setError('')
    try {
      const res = await fetch(`/api/admin/customers/${customerId}/price?${new URLSearchParams({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}) })}`, { headers: shownCompany() }), data = await res.json()
      if (res.ok) setItem(data); else { setItem(null); setError(data.error || t('error.generic')) }
    } catch { setItem(null); setError(t('error.network')) }
  }
  return <><ItemPicker locationId="" all onPick={i => void pick(i)} />{error && <p className="note note-bad" role="alert">{error}</p>}
    {item && <div className="table-wrap"><table><thead><tr><th><bdi>{[item.name, item.size].filter(Boolean).join(t('common.comma'))}</bdi></th><th className="num">{t('lists.normal')}</th><th className="num">{t('customers.pays')}</th></tr></thead><tbody>{item.prices.map(p => <tr key={p.pack?.name ?? ''}><td>{p.pack ? t('packs.of', { name: p.pack.name, size: qty(t, p.pack.size, item.measure) }) : t(item.measure === 'PIECE' ? 'packs.piece' : `measure.${item.measure as 'KG'}`)}</td><td className="num">{money(p.own)}</td><td className="num"><strong>{money(p.price)}</strong>{p.from !== 'own' && <div className="muted">{t(p.from === 'list' ? 'customers.pays.list' : 'customers.pays.off')}</div>}</td></tr>)}</tbody></table></div>}</>
}
