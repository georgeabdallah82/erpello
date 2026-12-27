import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Denied } from '@/components/denied'
import { RecordPage } from '@/components/record'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime } from '@/lib/i18n'
import { getI18n } from '@/lib/i18n/server'
import { pageUser } from '@/lib/page'
import { hasPermission } from '@/lib/permissions'
import { SERIAL_PILL, type SerialKind, type SerialState } from '@/lib/serials'
import { serialPage } from '@/lib/serials-server'
import { SerialActions } from '../actions'

export async function generateMetadata() { return { title: (await getI18n()).t('serials.one') } }
export default async function SerialPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await pageUser('inventory.view')
  if (!user) return <Denied />
  const { t, locale } = await getI18n(), { id } = await params, [x, { timeZone }] = await Promise.all([serialPage(id), getCompanyProfile()])
  if (!x) notFound()
  const { serial, docs, who } = x, status = serial.status as SerialState, seesCustomers = hasPermission(user, 'customers.view'), free = status === 'ON_SHELF' && !serial.deliveryId && hasPermission(user, 'inventory.manage')
  const product = <><bdi>{serial.product.name}</bdi>{serial.variant && <> · <bdi>{serial.variant.name}</bdi></>}</>
  return <RecordPage title={<><h1><span className="ltr">{serial.code}</span></h1><span className={SERIAL_PILL[status]}>{t(`serials.state.${status}`)}</span>{serial.deliveryId && <span className="pill pill-wait">{t('serials.held')}</span>}</>} sub={<Link href={`/admin/stock/${serial.productId}`}>{product}</Link>}
    actions={free && <SerialActions id={serial.id} code={serial.code} fresh={serial.events.every(e => e.kind === 'ADDED' || e.kind === 'RECEIVED')} />}
    shortcuts={[serial.shelf && { label: t('stock.location'), value: <bdi>{serial.shelf.location.name}</bdi> }, serial.delivery && hasPermission(user, 'fulfillments.view') && { label: t('deliveries.delivery'), value: <span className="ltr">{serial.delivery.number}</span>, href: `/admin/deliveries/${serial.delivery.id}` }]}>
    <section className="card"><h2>{t('serials.story')}</h2><ol className="history-list">{[...serial.events].reverse().map(e => { const doc = e.ref ? docs.get(e.ref) : undefined; return <li key={e.id}><span className="muted">{formatDateTime(e.createdAt, locale, timeZone)}</span><div><strong>{t(`serials.kind.${e.kind as SerialKind}`)}</strong>{doc && <> <Link className="ltr" href={doc.href}>{doc.number}</Link></>}{e.customer && <> · {seesCustomers ? <Link href={`/admin/customers/${e.customer.id}`}><bdi>{e.customer.name}</bdi></Link> : <bdi>{e.customer.name}</bdi>}</>}
      {(e.note || (e.actorId && who.has(e.actorId))) && <div className="muted">{e.note && <bdi>{e.note}</bdi>}{e.note && e.actorId && who.has(e.actorId) && ' · '}{e.actorId && <bdi>{who.get(e.actorId)}</bdi>}</div>}</div></li> })}</ol></section>
  </RecordPage>
}
