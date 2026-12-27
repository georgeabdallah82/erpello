import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { direction, formatDateTime, formatDay, isLocale, messagesFor, translator } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { landedOn } from '@/lib/landed-server'
import { addressOf, openLocations } from '@/lib/locations'
import { measureOf, per, qty, qtyWords, scaleOf } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { packText, priceEach } from '@/lib/packs'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { internationalPhone } from '@/lib/phone'
import { db } from '@/lib/prisma'
import { vatOn } from '@/lib/purchase-orders'
import { openSuppliers } from '@/lib/suppliers'
import { OrderForm } from '../order-form'
import { ORDER_PILL } from '../pill'
import { PlacedOrder, SendOrder } from '../placed-order'
import { RecordPage } from '@/components/record'
import { stepsOf } from '@/lib/steps'

export async function generateMetadata() { return { title: (await getI18n()).t('purchases.order') } }
export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('purchaseOrders.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), x = await db.purchaseOrder.findUnique({ where: { id: (await params).id }, include: { items: true, supplier: true, location: true, receipts: { include: { lines: true, bill: { select: { id: true, number: true } } }, orderBy: { createdAt: 'asc' } } } })
  if (!x) notFound()
  const [products, company, open, suppliers, today] = await Promise.all([db.product.findMany({ where: { id: { in: x.items.map(i => i.productId) } }, select: { id: true, name: true, sku: true, packs: { select: { name: true, size: true }, orderBy: { size: 'asc' } }, variants: { select: { id: true, name: true, sku: true } } } }), getCompanyProfile(), openLocations(), openSuppliers(), companyToday()])
  const added = x.receipts.length && hasPermission(user, 'payables.view') ? await landedOn(x.receipts.map(r => r.id)) : []
  const who = new Map((await db.user.findMany({ where: { id: { in: x.receipts.flatMap(r => r.createdById ?? []) } }, select: { id: true, name: true } })).map(u => [u.id, u.name]))
  const items = x.items.map(i => { const p = products.find(y => y.id === i.productId), v = p?.variants.find(y => y.id === i.variantId); return { ...i, packs: p?.packs ?? [], price: i.unitCost === null ? null : priceEach({ ...i, quantity: i.quantityOrdered, total: i.totalCost, unitCost: i.unitCost }), name: p?.name ?? '', size: v?.name ?? null, sku: v?.sku ?? p?.sku ?? '' } }).sort((a, b) => a.name.localeCompare(b.name) || (a.size ?? '').localeCompare(b.size ?? '')), of = new Map(items.map(i => [i.id, i]))
  const canEdit = hasPermission(user, 'purchaseOrders.manage'), draft = x.status === 'DRAFT', coming = x.status === 'ORDERED' || x.status === 'PARTIALLY_RECEIVED', vat = vatOn(x.totalCost, x.vatBps), at = (d: Date) => formatDateTime(d, locale, company.timeZone)
  const itemCell = (i: { name: string; size: string | null; sku: string }) => <><bdi>{i.name}</bdi>{i.size && <span className="muted"> · <bdi>{i.size}</bdi></span>}<div className="muted"><span className="ltr">{i.sku}</span></div></>
  type Packed = { packName: string | null; packSize: number | null; measure: string }
  const packed = (say: typeof t, pieces: number, l: Packed) => l.packSize ? <><bdi className="packed">{packText(pieces, l, say)}</bdi><div className="muted">{qtyWords(say, pieces, l.measure)}</div></> : <bdi>{qty(say, pieces, l.measure)}</bdi>
  // The price is for a pack, a piece, or a whole kilo.
  const forOne = (say: typeof t, l: Packed) => !l.packSize && scaleOf(l.measure) !== 1 && <div className="muted">{per(say, l.measure)}</div>
  const totals = (say: typeof t, l: typeof locale) => <dl className="totals"><div><dt>{say('purchases.goods')}</dt><dd>{formatMoney(x.totalCost, l)}</dd></div>{x.vatBps > 0 && <div><dt>{say('purchases.vat')} {`${x.vatBps / 100}%`}</dt><dd>{formatMoney(vat, l)}</dd></div>}<div><dt>{say('purchases.total')}</dt><dd>{formatMoney(x.totalCost + vat, l)}</dd></div></dl>
  const bills = hasPermission(user, 'payables.view') ? x.receipts.flatMap(r => (r.bill ? [r.bill] : [])) : [], late = coming && !!x.expectedOn && day(x.expectedOn) < today, state = (s: 'DRAFT' | 'ORDERED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED') => t(`purchases.status.${s}`)
  const record = {
    title: <><h1>{t('purchases.order')} <span className="ltr">{x.number}</span></h1><span className={ORDER_PILL[x.status]}>{t(`purchases.status.${x.status}`)}</span>{late && <span className="pill pill-bad">{t('purchases.late')}</span>}</>, sub: <>{x.supplier && <><Link href={`/admin/suppliers/${x.supplier.id}`}><bdi>{x.supplier.name}</bdi></Link> · </>}{t('transfers.created', { when: at(x.createdAt) })}{x.orderedAt && ` ${t('purchases.orderedOn', { when: at(x.orderedAt) })}`}{x.receivedAt && ` ${t('purchases.finishedOn', { when: at(x.receivedAt) })}`}</>,
    steps: stepsOf([{ at: 'DRAFT', label: state('DRAFT') }, { at: 'ORDERED', label: state('ORDERED') }, { at: 'PARTIALLY_RECEIVED', label: state('PARTIALLY_RECEIVED'), only: true }, { at: 'RECEIVED', label: state('RECEIVED') }], x.status, x.status === 'CANCELLED' ? { label: state('CANCELLED') } : undefined),
    about: [{ entity: 'PurchaseOrder', id: x.id }, ...bills.map(b => ({ entity: 'SupplierBill', id: b.id, href: `/admin/bills/${b.id}` }))],
    shortcuts: [x.receipts.length > 0 && { label: t('purchases.deliveries'), value: x.receipts.length, href: '#deliveries' }, bills.length > 0 && { label: t('page.bills'), value: bills.length, href: bills.length === 1 ? `/admin/bills/${bills[0].id}` : '#deliveries' }, { label: t('purchases.total'), value: formatMoney(x.totalCost + vat, locale) }],
  }
  if (draft && canEdit) {
    // Its own supplier and location are always in the lists, also when one was turned off since.
    const locations = [...open, ...(x.location && !open.some(l => l.id === x.locationId) ? [{ id: x.location.id, name: x.location.name }] : [])], from = [...suppliers, ...(x.supplier && !suppliers.some(s => s.id === x.supplierId) ? [x.supplier] : [])].map(s => ({ id: s.id, name: s.name, vatBps: s.vatBps }))
    return <RecordPage {...record}><OrderForm key={x.updatedAt.toISOString()} locations={locations} suppliers={from} order={{ id: x.id, updatedAt: x.updatedAt.toISOString(), supplierId: x.supplierId ?? '', locationId: x.locationId ?? '', vatPercent: x.vatBps / 100, expectedOn: x.expectedOn ? day(x.expectedOn) : '', notes: x.notes ?? '', lines: items.map(i => ({ measure: measureOf(i.measure), productId: i.productId, variantId: i.variantId, name: i.name, size: i.size, sku: i.sku, quantity: i.quantityOrdered / (i.packSize ?? 1), unitCost: i.price, pack: i.packSize ? { name: i.packName!, size: i.packSize } : null, packs: i.packSize && !i.packs.some(p => p.name === i.packName && p.size === i.packSize) ? [...i.packs, { name: i.packName!, size: i.packSize }] : i.packs })) }} /></RecordPage>
  }
  // What the supplier gets is in their language.
  const theirs = isLocale(x.supplier?.language) ? x.supplier.language : 'en', say = translator(messagesFor(theirs)), ours = theirs === 'ar' ? company.nameAr || company.name : company.name, address = (theirs === 'ar' && company.addressAr) || company.address, ship = x.location && [x.location.name, addressOf(x.location.addressJson)].filter(Boolean).join(', ')
  const message = [say('purchases.msg.hello', { company: ours, number: x.number }), '', ...items.map(i => `- ${i.packSize ? packText(i.quantityOrdered, i, say) : scaleOf(i.measure) === 1 ? `${i.quantityOrdered} x` : qty(say, i.quantityOrdered, i.measure)} ${i.name}${i.size ? ` (${i.size})` : ''} [${i.sku}]`), '', ...(ship ? [`${say('purchases.deliverTo')}: ${ship}`] : []), ...(x.expectedOn ? [`${say('purchases.expected')}: ${formatDay(x.expectedOn, theirs)}`] : []), ...(x.notes ? [x.notes] : []), say('purchases.msg.thanks')].join('\n')
  const actions = <>{coming && canEdit && <a className="btn btn-main" href="#receive">{t('purchases.receive')}</a>}{x.status !== 'CANCELLED' && x.supplier && <SendOrder message={message} whatsapp={internationalPhone(x.supplier.phone, company.country)} email={x.supplier.email ?? ''} subject={`${say('purchases.order')} ${x.number} - ${ours}`}>
      <article className="paper" dir={direction(theirs)} lang={theirs}><header><div>{company.logoFile && <img src={`/api/files/${company.logoFile}`} alt="" />}<strong><bdi>{ours}</bdi></strong>{address && <span><bdi>{address}</bdi></span>}{company.phone && <span className="ltr">{company.phone}</span>}{company.vatNumber && <span>{say('company.vatNumber')}: <span className="ltr">{company.vatNumber}</span></span>}</div><div><strong className="paper-title">{say('purchases.order')}</strong><strong className="ltr">{x.number}</strong><span>{formatDateTime(x.orderedAt!, theirs, company.timeZone)}</span></div></header>
        <dl className="facts"><div><dt>{say('products.vendor')}</dt><dd><bdi>{x.supplier.name}</bdi>{x.supplier.address && <><br /><bdi>{x.supplier.address}</bdi></>}</dd></div><div><dt>{say('purchases.deliverTo')}</dt><dd><bdi>{ship}</bdi></dd></div>{x.expectedOn && <div><dt>{say('purchases.expected')}</dt><dd>{formatDay(x.expectedOn, theirs)}</dd></div>}</dl>
        <table><thead><tr><th>{say('products.product')}</th><th>{say('products.sku')}</th><th className="num">{say('stock.quantity')}</th><th className="num">{say('purchases.unitCost')}</th><th className="num">{say('purchases.total')}</th></tr></thead><tbody>{items.map(i => <tr key={i.id}><td><bdi>{i.name}</bdi>{i.size && <> · <bdi>{i.size}</bdi></>}</td><td><span className="ltr">{i.sku}</span></td><td className="num">{packed(say, i.quantityOrdered, i)}</td><td className="num">{formatMoney(i.price!, theirs)}{forOne(say, i)}</td><td className="num">{formatMoney(i.totalCost, theirs)}</td></tr>)}</tbody></table>{totals(say, theirs)}{x.notes && <p><bdi>{x.notes}</bdi></p>}</article></SendOrder>}</>
  return <RecordPage {...record} actions={actions}>
    <section className="card"><dl className="facts"><div><dt>{t('products.vendor')}</dt><dd>{x.supplier ? <bdi>{x.supplier.name}</bdi> : t('purchases.noSupplier')}</dd></div><div><dt>{t('purchases.deliverTo')}</dt><dd><bdi>{x.location?.name}</bdi></dd></div>{x.expectedOn && <div><dt>{t('purchases.expected')}</dt><dd>{formatDay(x.expectedOn, locale)}{coming && day(x.expectedOn) < today && <> <span className="pill pill-bad">{t('purchases.late')}</span></>}</dd></div>}{x.notes && <div><dt>{t('purchases.notes')}</dt><dd><bdi>{x.notes}</bdi></dd></div>}</dl>
      <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('purchases.ordered')}</th><th className="num">{t('transfers.arrived')}</th><th className="num">{t('purchases.unitCost')}</th><th className="num">{t('purchases.total')}</th></tr></thead><tbody>{items.map(i => <tr key={i.id}><td>{itemCell(i)}</td><td className="num">{packed(t, i.quantityOrdered, i)}</td><td className="num"><span className={x.status === 'RECEIVED' && i.quantityReceived < i.quantityOrdered ? 'problem' : undefined}><bdi className="packed">{packText(i.quantityReceived, i, t)}</bdi></span></td><td className="num">{i.price === null ? '–' : formatMoney(i.price, locale)}{forOne(t, i)}</td><td className="num">{formatMoney(i.totalCost, locale)}</td></tr>)}</tbody></table></div>{totals(t, locale)}</section>
    {coming && canEdit && <PlacedOrder key={x.updatedAt.toISOString()} id={x.id} updatedAt={x.updatedAt.toISOString()} today={today} place={x.location!.name} lines={items.map(i => ({ id: i.id, name: i.name, size: i.size, sku: i.sku, ordered: i.quantityOrdered, received: i.quantityReceived, total: i.totalCost, packName: i.packName, packSize: i.packSize, measure: i.measure }))} />}
    {x.receipts.length > 0 && <section className="stack" id="deliveries"><h2>{t('purchases.deliveries')}</h2>{x.receipts.map(r => <div key={r.id} className="card"><div className="row"><h3 className="ltr">{r.number}</h3><span className="muted">{formatDay(r.receivedOn, locale)}{r.createdById && who.has(r.createdById) && <> · <bdi>{who.get(r.createdById)}</bdi></>}{r.reference && <> · {t('purchases.reference')}: <bdi>{r.reference}</bdi></>}</span></div>
      <div className="table-wrap"><table><thead><tr><th>{t('products.product')}</th><th className="num">{t('stock.quantity')}</th><th className="num">{t('purchases.unitCost')}</th><th>{t('batches.lot')}</th></tr></thead><tbody>{r.lines.map(l => <tr key={l.id}><td>{itemCell(of.get(l.orderItemId)!)}</td><td className="num">{packed(t, l.quantity, l)}</td><td className="num">{formatMoney(of.get(l.orderItemId)!.price!, locale)}{forOne(t, l)}</td><td>{l.lot && (hasPermission(user, 'inventory.view') ? <Link href={`/admin/batches?view=all&q=${encodeURIComponent(l.lot)}`}><bdi>{l.lot}</bdi></Link> : <bdi>{l.lot}</bdi>)}{l.expiresOn && <div className="muted">{t('batches.expires')}: {formatDay(l.expiresOn, locale)}</div>}</td></tr>)}</tbody></table></div>
      <p>{t('purchases.delivery.total', { goods: formatMoney(r.goodsTotal, locale), vat: formatMoney(r.vatAmount, locale), total: formatMoney(r.goodsTotal + r.vatAmount, locale) })}{r.bill && hasPermission(user, 'payables.view') && <> {t('bills.bill')}: <Link href={`/admin/bills/${r.bill.id}`} className="ltr">{r.bill.number}</Link></>}</p>
      {added.some(a => a.receiptId === r.id) && <div><strong>{t('landed.title')}</strong><ul className="plain-list">{added.filter(a => a.receiptId === r.id).map(a => <li key={a.billId}><span><Link href={`/admin/bills/${a.billId}`} className="ltr">{a.number}</Link>{' '}<bdi>{a.supplier}</bdi></span><span>{formatMoney(a.amount, locale)}</span></li>)}</ul></div>}
      {hasPermission(user, 'payables.manage') && <div className="row"><Link className="btn" href={`/admin/bills/new?delivery=${r.id}`}>{t('landed.add')}</Link></div>}</div>)}</section>}
  </RecordPage>
}
