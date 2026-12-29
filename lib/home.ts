import { batchList, companyToday } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { owedList } from '@/lib/payables-server'
import { hasPermission, type Permission } from '@/lib/permissions'
import { db } from '@/lib/prisma'
import { invoiceList, owingList } from '@/lib/receivables-server'
import { orderList } from '@/lib/orders-server'
import { soldToday } from '@/lib/till-server'
import { stockLevels } from '@/lib/stock-list'
import { stockValue } from '@/lib/stock-value'

// Home: what the company has and owes, and what needs someone today. Each figure is the one its own page shows, read by
// the same code, and only for a person who may open that page. A figure that can't be read is an error, never a zero.
type Person = Parameters<typeof hasPermission>[0]
export async function homeFigures(user: Person) {
  const can = (p: Permission) => hasPermission(user, p), today = await companyToday(), only = <T,>(p: Permission, read: () => Promise<T>) => (can(p) ? read() : Promise.resolve(null))
  const { timeZone } = await getCompanyProfile()
  const [value, levels, expiring, owed, orders, owing, sold, toDeliver, low, flow] = await Promise.all([
    only('stockValue.view', async () => (await stockValue({ q: '', at: '', noCost: false }, 1, 1)).totals),
    only('inventory.view', async () => (await stockLevels({ q: '', locationId: '', page: 1, size: 1 })).counts),
    only('inventory.view', async () => (await batchList({ q: '', locationId: '', view: 'soon', today, page: 1, size: 1 })).buckets),
    only('payables.view', async () => (await owedList(today)).reduce((n, r) => ({ total: n.total + r.owed, late: n.late + r.owed - r.notDue, lateSuppliers: n.lateSuppliers + (r.owed > r.notDue ? 1 : 0) }), { total: 0, late: 0, lateSuppliers: 0 })),
    only('purchaseOrders.view', async () => {
      const open = await db.purchaseOrder.findMany({ where: { status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] } }, select: { expectedOn: true } })
      return { open: open.length, late: open.filter(o => o.expectedOn && o.expectedOn.toISOString().slice(0, 10) < today).length }
    }),
    only('receivables.view', async () => (await owingList(today)).reduce((n, r) => ({ total: n.total + r.owed, late: n.late + r.owed - r.notDue, lateCustomers: n.lateCustomers + (r.owed > r.notDue ? 1 : 0) }), { total: 0, late: 0, lateCustomers: 0 })),
    only('pos.approve', () => soldToday(timeZone)),
    only('orders.view', async () => { const open = await db.salesOrder.findMany({ where: { kind: 'ORDER', status: 'OPEN' }, select: { wantedOn: true } }); return { open: open.length, late: open.filter(o => o.wantedOn && o.wantedOn.toISOString().slice(0, 10) < today).length } }),
    only('inventory.view', async () => (await stockLevels({ q: '', locationId: '', state: 'low', page: 1, size: 6 })).rows),
    // From a quote to its money: each step as its own list counts it.
    Promise.all([
      ...(['QUOTE', 'ORDER'] as const).map(kind => only('orders.view', async () => { const l = await orderList(kind, { q: '', customerId: '', view: 'open', today, page: 1, size: 1 }); return { step: kind, count: l.total, sum: l.sum } })),
      ...(['open', 'overdue'] as const).map(view => only('receivables.view', async () => { const l = await invoiceList({ q: '', customerId: '', view, today, page: 1, size: 1 }); return { step: view, count: l.total, sum: l.left } })),
    ]).then(steps => steps.flatMap(s => s ?? [])),
  ])
  return { value, levels, expiring, owed, orders, owing, sold, toDeliver, low, flow }
}
