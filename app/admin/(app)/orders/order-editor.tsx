import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { EXEMPT, VAT } from '@/lib/lists'
import { deliveryTypesOn, feesOn, taxes } from '@/lib/lists-server'
import { openLocations } from '@/lib/locations'
import type { Measure } from '@/lib/measures'
import { QUOTE_DAYS, type OrderKind } from '@/lib/orders'
import { orderCustomers, orderPage } from '@/lib/orders-server'
import { pageUser } from '@/lib/page'
import { addDays } from '@/lib/payables'
import { hasPermission } from '@/lib/permissions'
import { linePrices } from '@/lib/receivables-server'
import { sellers } from '@/lib/salespeople-server'
import { OrderForm, type OrderStart } from './order-form'

// The page that makes a quote or an order, or changes one (`id`).
export async function OrderEditor({ kind, id, customerId = '' }: { kind: OrderKind; id?: string; customerId?: string }) {
  const user = await pageUser('orders.manage')
  if (!user) return <Denied />
  const { t } = await getI18n(), page = id ? await orderPage(kind, id) : null
  if (id && !page) notFound()
  const quote = kind === 'QUOTE', order = page?.order, one = order?.userId ?? customerId, [found, locations, today, company, people, taxList, fees, ways] = await Promise.all([one ? orderCustomers('', one, hasPermission(user, 'receivables.view')) : [], openLocations(), companyToday(), getCompanyProfile(), sellers(), taxes(), feesOn(), deliveryTypesOn(order?.deliveryTypeId)])
  const title = <div className="page-head"><div><h1>{order ? <>{t('common.edit')} <span className="ltr">{order.number}</span></> : t(quote ? 'quotes.add' : 'orders.add')}</h1><p>{t(order?.status === 'OPEN' && !quote ? 'orders.edit.intro' : quote ? 'quotes.new.intro' : 'orders.new.intro')}</p></div></div>
  if (order && !['DRAFT', 'OPEN'].includes(order.status)) return <>{title}<p className="note">{t('orders.err.ended')}</p></>
  if (page?.lines.some(l => l.away)) return <>{title}<p className="note">{t('orders.err.onTheWay')}</p></>
  const prices = page ? await linePrices(order!.userId, page.lines.flatMap(l => (l.productId ? [{ productId: l.productId, variantId: l.variantId }] : []))) : []
  const was: OrderStart | undefined = page && order ? { id: order.id, version: order.version, open: order.status === 'OPEN', orderedOn: day(order.orderedOn), wantedOn: order.wantedOn ? day(order.wantedOn) : '', locationId: order.locationId ?? '', reference: order.reference ?? '', notes: order.notes ?? '', address: order.address ?? '', salespersonId: order.salespersonId ?? '', deliveryTypeId: order.deliveryTypeId ?? '', customerFixed: page.lines.some(l => l.delivered),
    lines: page.lines.map(l => { const p = prices.find(x => x.productId === l.productId && x.variantId === l.variantId); return { key: l.id, id: l.id, productId: l.productId, variantId: l.variantId, description: l.description, sku: '', measure: l.measure as Measure, quantity: l.quantity / (l.packSize ?? 1), unitPrice: l.unitPrice, typed: true, discountPercent: l.discountBps ? l.discountBps / 100 : null, tax: l.taxId ?? (l.vatBps ? VAT : EXEMPT), packs: p?.packs ?? [], pack: l.packSize && l.packName ? { name: l.packName, size: l.packSize } : null, prices: p?.prices ?? [] } }) } : undefined
  return <>{title}<OrderForm people={people} kind={kind} customer={found[0] ?? null} was={was} company={{ pricesWithVat: company.pricesWithVat, taxes: taxList, fees }} ways={ways} locations={locations} today={today} until={addDays(today, QUOTE_DAYS)} overLimit={hasPermission(user, 'receivables.manage')} /></>
}
