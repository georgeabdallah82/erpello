import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { linkToken, type LinkKind, type LinkTo } from '@/lib/company/link'
import { settleRecent, takesCards } from '@/lib/online-payments'
import { deliveryWorth, orderPage } from '@/lib/orders-server'
import type { Permission } from '@/lib/permissions'
import { paperOf } from '@/lib/papers-server'
import { db } from '@/lib/prisma'
import { invoicePage } from '@/lib/receivables-server'
import { userError } from '@/lib/user-error'

// The records that have a private link: who may share one, and whether it opens. `linkVersion` goes up with every new link, so the
// ones sent before stop working at once.
export type Shared = Exclude<LinkKind, 'gateway'>
export const SHARED: Shared[] = ['invoice', 'quote', 'driver']
export const MAY_SHARE: Record<Shared, Permission> = { invoice: 'receivables.manage', quote: 'orders.manage', driver: 'fulfillments.manage' }
export const SHARED_ENTITY: Record<Shared, string> = { invoice: 'CustomerInvoice', quote: 'SalesOrder', driver: 'Driver' }
type State = { name: string; linkOffAt: Date | null; linkVersion: number }
async function stateOf(kind: LinkKind, id: string): Promise<State | null> {
  const link = { linkOffAt: true, linkVersion: true } as const, where = { id }
  if (kind === 'invoice') { const x = await db.customerInvoice.findUnique({ where, select: { ...link, number: true } }); return x && { ...x, name: x.number } }
  if (kind === 'quote') { const x = await db.salesOrder.findUnique({ where, select: { ...link, number: true, kind: true } }); return x?.kind === 'QUOTE' ? { ...x, name: x.number } : null }
  if (kind === 'driver') { const x = await db.driver.findUnique({ where, select: { ...link, name: true, active: true } }); return x && { ...x, linkOffAt: x.active ? x.linkOffAt : new Date(0) } }
  return null
}
export type LinkState = { kind: Shared; id: string; path: string; on: boolean }
export async function linkOf(kind: Shared, id: string): Promise<LinkState> {
  const x = await stateOf(kind, id)
  if (!x) throw userError('link.err.gone', 404)
  return { kind, id, path: `/l/${await linkToken({ kind, id, version: x.linkVersion })}`, on: !x.linkOffAt }
}
export const linkOpens = async ({ kind, id, version }: LinkTo) => { const x = await stateOf(kind, id); return !!x && !x.linkOffAt && x.linkVersion === version }
export async function changeLink(kind: Shared, id: string, action: unknown) {
  const before = await stateOf(kind, id), data = action === 'on' ? { linkOffAt: null } : action === 'off' ? { linkOffAt: new Date() } : action === 'renew' ? { linkOffAt: null, linkVersion: { increment: 1 } } : null
  if (!before) throw userError('link.err.gone', 404)
  if (!data) throw userError('error.invalid')
  const what = { where: { id }, data }
  await (kind === 'invoice' ? db.customerInvoice.update(what) : kind === 'quote' ? db.salesOrder.update(what) : db.driver.update(what))
  return { ...await linkOf(kind, id), name: before.name }
}

// ---- What each page shows ----
export async function linkPage(to: LinkTo, ref: string) {
  if (!(await linkOpens(to))) return null
  const company = await getCompanyProfile()
  if (to.kind === 'invoice') {
    await settleRecent(to.id, 'page')
    const x = (await invoicePage(to.id))!, [cards, own, tried] = await Promise.all([takesCards(), paperOf(x.invoice.kind === 'DEBIT_NOTE' ? 'debitNote' : 'customerInvoice'), ref ? db.invoicePayment.findFirst({ where: { gatewayRef: ref, invoiceId: to.id }, select: { status: true, amount: true } }) : null])
    return { kind: 'invoice' as const, company, own, x, cards, tried }
  }
  if (to.kind === 'quote') return { kind: 'quote' as const, company, own: await paperOf('salesQuote'), x: (await orderPage('QUOTE', to.id))! }
  const [driver, rows, today] = await Promise.all([db.driver.findUniqueOrThrow({ where: { id: to.id }, select: { name: true } }), db.salesDelivery.findMany({ where: { driverId: to.id, status: 'OUT' }, orderBy: [{ leftOn: 'asc' }, { number: 'asc' }], take: 100, include: { lines: { include: { orderLine: true }, orderBy: { orderLine: { position: 'asc' } } }, order: { include: { customer: { select: { name: true, phone: true } } } } } }), companyToday()])
  return { kind: 'driver' as const, company, driver, today, rows: rows.map(d => ({ id: d.id, number: d.number, leftOn: day(d.leftOn), customer: d.order.customer, address: d.address, note: d.note, total: deliveryWorth(d.order, d.lines), lines: d.lines.map(l => ({ id: l.id, description: l.orderLine.description, quantity: l.quantity, measure: l.orderLine.measure, packName: l.orderLine.packName, packSize: l.orderLine.packSize })) })) }
}
