import Link from 'next/link'
import { formatDay, type Locale, type Translate } from '@/lib/i18n'
import { per, qty } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import type { Offer } from '@/lib/supplier-prices'
import { priceForOne } from '@/lib/their-prices'

// Every supplier's price for a product, next to each other. The lowest for one piece or kilo is marked.
export function Offers({ t, locale, offers, measure }: { t: Translate; locale: Locale; offers: Offer[]; measure: string }) {
  const money = (n: number) => formatMoney(n, locale), each = (o: Offer) => priceForOne(o, measure), rivals = (o: Offer) => offers.filter(x => x.variantId === o.variantId), sizes = offers.some(o => o.size)
  const lowest = (o: Offer) => new Set(rivals(o).map(x => x.supplierId)).size > 1 && rivals(o).every(x => each(o) <= each(x))
  return <section className="card"><h2>{t('asks.offers')}</h2><div className="table-wrap"><table><thead><tr><th>{t('products.vendor')}</th>{sizes && <th>{t('products.variant')}</th>}<th>{t('packs.unit')}</th><th className="num">{t('asks.price')}</th><th className="num">{per(t, measure) || t('measure.each')}</th><th>{t('asks.since')}</th></tr></thead><tbody>{offers.map(o => <tr key={o.id}>
    <td><Link href={`/admin/suppliers/${o.supplierId}`}><bdi>{o.supplier}</bdi></Link>{o.supplierCode && <div className="muted"><span className="ltr">{o.supplierCode}</span></div>}</td>{sizes && <td>{o.size ? <bdi>{o.size}</bdi> : t('asks.everySize')}</td>}
    <td>{o.packName ? t('packs.of', { name: o.packName, size: qty(t, o.packSize!, measure) }) : t(measure === 'PIECE' ? 'packs.piece' : `measure.${measure as 'KG'}`)}</td><td className="num">{money(o.price)}</td><td className="num">{money(each(o))}{lowest(o) && <div><span className="pill pill-ok">{t('asks.lowest')}</span></div>}</td><td>{formatDay(o.updatedAt, locale)}</td></tr>)}</tbody></table></div></section>
}
