import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday, day } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { acceptQuote, confirmOrder, deliveryArrived, deliveryBack, deliveryList, deliveryPage, endOrder, giveToDriver, holdAgain, orderList, orderPage, ordersHolding, returnList, saveDriver, saveOrder, sendDelivery } from '@/lib/orders-server'
import { createLocation, deleteLocation, readLocation, updateLocation } from '@/lib/locations'
import { SOON_DAYS, addDays } from '@/lib/payables'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { createCreditNote, createInvoice, invoiceList, owedBy, saveTerms, voidInvoice } from '@/lib/receivables-server'
import { lineAmounts } from '@/lib/receivables'
import { whatToReorder } from '@/lib/reorder'
import { adjustStock, type Unit } from '@/lib/stock'
import { UserError } from '@/lib/user-error'
import { addLines } from '@/lib/vat'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => { for (const id of ['shop', 'depot']) await db.storeLocation.create({ data: { id, name: id, handle: id, isDefault: id === 'shop' } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
let made = 0
const customer = async (name: string) => (await db.customer.create({ data: { name, code: `O-${++made}` } })).id
const add = (unit: Unit, quantity: number, locationId = 'shop') => adjustStock(ME, { unit, locationId, kind: 'add', quantity, reason: 'found', seen: undefined })
const make = async (sku: string, stock = 0, more: object = {}): Promise<Unit> => { const unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1110, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }; if (stock) await add(unit, stock); return unit }
const shelf = async (u: Unit, locationId = 'shop') => { const i = await db.inventoryItem.findFirst({ where: { ...u, locationId } }); return [i?.quantity ?? 0, i?.reserved ?? 0] }
type L = { id?: string; quantity: number; unitPrice: number; vat?: boolean; discountPercent?: number; measure?: string; pack?: { name: string; size: number } | null; productId?: string; variantId?: string | null; description?: string }
const total = (lines: L[]) => addLines(lines.map(l => lineAmounts({ ...l, pack: l.pack ?? null, measure: l.measure ?? 'PIECE', discountBps: (l.discountPercent ?? 0) * 100, vatBps: l.vat ? 1100 : 0 }, true)), true).total
const input = (customerId: string, lines: L[], more: object = {}) => ({ clientRef: ref(), customerId, locationId: 'shop', confirm: true, lines, total: total(lines), ...more })
const order = async (customerId: string, lines: L[], more: object = {}) => (await saveOrder(ME, 'ORDER', input(customerId, lines, more))).order
const quote = async (customerId: string, lines: L[], more: object = {}) => (await saveOrder(ME, 'QUOTE', input(customerId, lines, more))).order
const look = async (id: string) => (await orderPage('ORDER', id))!
const lineIds = async (id: string) => (await look(id)).lines.map(l => l.id)
const send = async (orderId: string, counts: number[], more: object = {}) => { const ids = await lineIds(orderId); return sendDelivery(ME, { orderId, clientRef: ref(), lines: counts.map((quantity, i) => ({ id: ids[i], quantity })), ...more }) }
const list = async (kind: 'QUOTE' | 'ORDER', view: string, customerId = '') => (await orderList(kind, { q: '', customerId, view: view as 'all', today: await companyToday(), page: 1, size: 50 })).rows
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }

describe('orders', () => {
  it('sets goods aside, and only a delivery that arrived takes them out, makes the invoice and reaches the books', inA(async () => {
    const c = await customer('Path'), x = await make('P1', 10), changes: object[] = []; let o = { id: '' }
    changes.push(await diff(async () => { const made = await order(c, [{ ...x, quantity: 6, unitPrice: 1110, vat: true }, { description: 'Fitting', quantity: 1, unitPrice: 500 }]); o = made; assert.match(made.number, /^SO-\d{5}$/); assert.equal(made.status, 'OPEN') }))
    assert.deepEqual(await shelf(x), [10, 6]); assert.equal((await owedBy(db, c)).owed, 0)
    await assert.rejects(createInvoice(ME, { ...input(c, [{ ...x, quantity: 5, unitPrice: 100 }]) }), key('stock.err.short'), 'what is set aside is not for others')
    let sent = { id: '' }; changes.push(await diff(async () => { sent = (await send(o.id, [4, 0])).delivery })); assert.deepEqual(await shelf(x), [10, 6]); assert.equal((await look(o.id)).state, 'OUT')
    assert.deepEqual(changes, [{}, {}], 'nothing is sold yet')
    assert.deepEqual(await diff(async () => { const { invoice } = await deliveryArrived(ME, sent.id, {}); assert.deepEqual([invoice!.total, invoice!.vatAmount, invoice!.locationId], [4440, 440, 'shop']) }), { receivable: 4440, sales: -4000, tax: -440, stock: -1600, cogs: 1600 })
    assert.deepEqual(await shelf(x), [6, 2]); assert.equal((await owedBy(db, c)).owed, 4440); assert.equal((await look(o.id)).state, 'PART')
    const again = await deliveryArrived(ME, sent.id, {}); assert.equal(again.again, true); assert.equal(await db.customerInvoice.count({ where: { userId: c } }), 1)
    const { invoice } = await send(o.id, [2, 1], { now: true, paid: { method: 'CASH', amount: 2720 } }); assert.equal(invoice!.total, 2720); assert.deepEqual(await shelf(x), [4, 0]); assert.equal((await owedBy(db, c)).owed, 4440)
    const done = await look(o.id); assert.equal(done.state, 'DONE'); assert.equal((await db.customerInvoice.aggregate({ where: { userId: c }, _sum: { total: true } }))._sum.total, done.order.total, 'the invoices add up to the order')
  }))
  it('every open order and unpaid invoice is in exactly one column of its board, and the columns add up to the list', inA(async () => {
    const c = await customer('Columns'), today = await companyToday(), rich = await make('BOARD1', 40), poor = await make('BOARD2', 1)
    await order(c, [{ ...rich, quantity: 2, unitPrice: 100 }]); await order(c, [{ ...poor, quantity: 3, unitPrice: 100 }]); const away = await order(c, [{ ...rich, quantity: 5, unitPrice: 100 }]); await send(away.id, [5]); await order(c, [{ ...rich, quantity: 1, unitPrice: 700 }], { confirm: false })
    const column = async (view: string) => { const l = await orderList('ORDER', { q: '', customerId: c, view: view as 'all', today, page: 1, size: 1 }); return [l.total, l.sum] }
    assert.deepEqual([await column('draft'), await column('waiting'), await column('ready'), await column('out'), await column('done')], [[1, 700], [1, 300], [1, 200], [1, 500], [0, 0]]); assert.deepEqual(await column('open'), [3, 1000])
    const before = addDays(today, -30); for (const [due, amount] of [[-1, 100], [0, 200], [SOON_DAYS, 400], [SOON_DAYS + 1, 800]]) await createInvoice(ME, { ...input(c, [{ description: 'Work', quantity: 1, unitPrice: amount }]), issuedOn: before, dueOn: addDays(today, due) })
    const owed = async (view: string) => { const l = await invoiceList({ q: '', customerId: c, view: view as 'all', today, page: 1, size: 1 }); return [l.total, l.left] }
    assert.deepEqual([await owed('later'), await owed('soon'), await owed('overdue'), await owed('open'), await owed('paid')], [[1, 800], [2, 600], [1, 100], [4, 1500], [0, 0]])
  }))
  it('parts of an order add up to it to the cent, with a discount and VAT', inA(async () => {
    const c = await customer('Cents'), x = await make('C1', 30), o = await order(c, [{ ...x, quantity: 7, unitPrice: 333, vat: true, discountPercent: 13 }, { ...x, quantity: 3, unitPrice: 101, vat: true }])
    for (const n of [[1, 1], [2, 0], [3, 1], [1, 1]]) await send(o.id, n, { now: true })
    const got = await db.customerInvoice.aggregate({ where: { userId: c }, _sum: { total: true, vatAmount: true } }); assert.deepEqual([got._sum.total, got._sum.vatAmount], [o.total, o.vatAmount]); assert.deepEqual(await shelf(x), [20, 0]); assert.equal((await look(o.id)).state, 'DONE')
  }))
  it('not enough stock: what there is is set aside, the rest waits and is taken when goods come in', inA(async () => {
    const c = await customer('Waits'), x = await make('W1', 3), o = await order(c, [{ ...x, quantity: 5, unitPrice: 100 }]); assert.deepEqual(await shelf(x), [3, 3])
    const { lines: [l] } = await look(o.id); assert.deepEqual([l.held, l.short], [3, 2]); assert.deepEqual((await list('ORDER', 'waiting', c)).map(r => r.id), [o.id])
    assert.equal((await whatToReorder(30)).find(r => r.productId === x.productId)?.free, -2, 'what customers wait for is on the list to buy')
    await assert.rejects(send(o.id, [4]), key('deliveries.err.short')); await add(x, 10); await assert.rejects(send(o.id, [6]), key('deliveries.err.more'))
    await holdAgain(o.id); assert.deepEqual(await shelf(x), [13, 5]); assert.deepEqual(await list('ORDER', 'waiting', c), []); assert.equal((await ordersHolding(x.productId))[0].reserved, 5)
  }))
  it('a draft sets nothing aside; confirming does, and never more than there is, also for two at once', inA(async () => {
    const c = await customer('Drafts'), x = await make('D1', 5), a = await order(c, [{ ...x, quantity: 4, unitPrice: 100 }], { confirm: false }), b = await order(c, [{ ...x, quantity: 4, unitPrice: 100 }], { confirm: false }); assert.equal(a.status, 'DRAFT'); assert.deepEqual(await shelf(x), [5, 0])
    await assert.rejects(send(a.id, [1]), key('deliveries.err.draft')); await Promise.all([a, b].map(o => confirmOrder(ME, o.id, {}))); assert.deepEqual(await shelf(x), [5, 5]); await assert.rejects(confirmOrder(ME, a.id, {}), key('orders.err.changed'))
    await endOrder(ME, 'ORDER', a.id, 'changed their mind'); await holdAgain(b.id); assert.deepEqual(await shelf(x), [5, 4]); assert.equal((await look(a.id)).state, 'CANCELLED')
    await assert.rejects(saveOrder(ME, 'ORDER', { ...input(c, [{ ...x, quantity: 1, unitPrice: 100 }]), version: 3 }, a.id), key('orders.err.ended'))
  }))
  it('sent goods that came back stay set aside; the last pieces can’t be promised twice', inA(async () => {
    const c = await customer('Back'), x = await make('B1', 4), o = await order(c, [{ ...x, quantity: 4, unitPrice: 100 }]), driver = await saveDriver(null, { name: 'Zed' }), { delivery } = await send(o.id, [4], { driverId: driver.id })
    await assert.rejects(send(o.id, [1]), key('deliveries.err.more')); await assert.rejects(endOrder(ME, 'ORDER', o.id, 'no more'), key('orders.err.onTheWay')); assert.deepEqual((await deliveryList({ q: 'zzz', view: 'all', driverId: '', page: 1, size: 9 })).rows, []); assert.deepEqual((await deliveryList({ q: '', view: 'out', driverId: driver.id, page: 1, size: 9 })).rows.map(r => [r.id, r.total]), [[delivery.id, 400]])
    await giveToDriver(delivery.id, ''); await deliveryBack(ME, delivery.id, 'nobody home'); assert.deepEqual(await shelf(x), [4, 4]); await assert.rejects(deliveryArrived(ME, delivery.id, {}), key('deliveries.err.ended')); assert.equal((await look(o.id)).state, 'OPEN')
    const both = await Promise.allSettled([1, 2].map(() => send(o.id, [3], { now: true }))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.deepEqual(await shelf(x), [1, 1])
    const same = { orderId: o.id, clientRef: ref(), lines: [{ id: (await lineIds(o.id))[0], quantity: 1 }], now: true }, twice = await Promise.all([1, 2, 3].map(() => sendDelivery(ME, same))); assert.equal(new Set(twice.map(t => t.delivery.id)).size, 1); assert.deepEqual(await shelf(x), [0, 0])
    await saveDriver(driver.id, { name: 'Zed', active: false }); const p = await order(c, [{ description: 'Work', quantity: 1, unitPrice: 5 }]); await assert.rejects(send(p.id, [1], { driverId: driver.id }), key('drivers.err.gone'))
  }))
  it('an open order can change: the goods set aside follow, and what was delivered is protected', inA(async () => {
    const c = await customer('Changes'), other = await customer('Other'), x = await make('E1', 10), y = await make('E2', 10); await add(x, 7, 'depot'); const o = await order(c, [{ ...x, quantity: 6, unitPrice: 100 }, { ...y, quantity: 2, unitPrice: 50 }]), [first, second] = await lineIds(o.id)
    const change = async (lines: L[], more: object = {}) => saveOrder(ME, 'ORDER', { ...input(c, lines), version: (await db.salesOrder.findUniqueOrThrow({ where: { id: o.id } })).version, ...more }, o.id)
    await assert.rejects(change([{ id: first, ...x, quantity: 1, unitPrice: 100 }], { version: 9 }), key('orders.err.changed'))
    await change([{ id: first, ...x, quantity: 8, unitPrice: 90 }]); assert.deepEqual([await shelf(x), await shelf(y)], [[10, 8], [10, 0]]); assert.equal((await look(o.id)).order.total, 720)
    await change([{ id: first, ...x, quantity: 8, unitPrice: 90 }], { locationId: 'depot' }); assert.deepEqual([await shelf(x), await shelf(x, 'depot')], [[10, 0], [7, 7]]); await change([{ id: first, ...x, quantity: 8, unitPrice: 90 }]); assert.deepEqual([await shelf(x), await shelf(x, 'depot')], [[10, 8], [7, 0]])
    await assert.rejects(change([{ id: second, ...y, quantity: 1, unitPrice: 1 }]), key('orders.err.changed')); await assert.rejects(change([{ id: first, ...y, quantity: 8, unitPrice: 90 }]), key('error.invalid'))
    const { delivery } = await send(o.id, [3]); await assert.rejects(change([{ id: first, ...x, quantity: 9, unitPrice: 90 }]), key('orders.err.onTheWay')); await deliveryArrived(ME, delivery.id, {})
    await assert.rejects(change([{ id: first, ...x, quantity: 2, unitPrice: 90 }]), key('orders.err.delivered')); await assert.rejects(change([{ ...y, quantity: 2, unitPrice: 90 }]), key('orders.err.delivered')); await assert.rejects(change([{ id: first, ...x, quantity: 8, unitPrice: 90 }], { customerId: other }), key('orders.err.customer'))
    await change([{ id: first, ...x, quantity: 5, unitPrice: 90 }, { ...y, quantity: 1, unitPrice: 10 }]); assert.deepEqual([await shelf(x), await shelf(y)], [[7, 2], [10, 1]])
    await endOrder(ME, 'ORDER', o.id, 'enough'); assert.deepEqual([await shelf(x), await shelf(y)], [[7, 0], [10, 0]]); assert.equal((await look(o.id)).state, 'CLOSED'); assert.equal((await owedBy(db, c)).owed, 270)
    const p = await order(c, [{ ...x, quantity: 4, unitPrice: 100 }]); await send(p.id, [1], { now: true }); await saveOrder(ME, 'ORDER', { ...input(c, [{ id: (await lineIds(p.id))[0], ...x, quantity: 1, unitPrice: 100 }]), version: 1 }, p.id); assert.equal((await look(p.id)).state, 'DONE', 'nothing is left to deliver')
  }))
  it('voiding a delivery’s invoice puts the goods back and the order waits again', inA(async () => {
    const c = await customer('Voided'), x = await make('X1', 5), o = await order(c, [{ ...x, quantity: 5, unitPrice: 100 }]), { invoice, delivery } = await send(o.id, [5], { now: true }); assert.equal((await look(o.id)).state, 'DONE')
    await voidInvoice(ME, invoice!.id, 'wrong day'); const p = await look(o.id); assert.deepEqual([p.state, p.lines[0].delivered, p.lines[0].short], ['OPEN', 0, 5]); assert.equal((await deliveryPage(delivery.id))!.status, 'VOID'); assert.deepEqual(await shelf(x), [5, 0])
    await holdAgain(o.id); await send(o.id, [5], { now: true }); assert.equal((await look(o.id)).state, 'DONE'); assert.equal((await owedBy(db, c)).owed, 500)
  }))
  it('packs go out whole, kilos in grams, and what isn’t counted needs no stock', inA(async () => {
    const c = await customer('Measures'), box = await make('K1', 30, { packs: [{ name: 'Box', size: 12, price: null }] }), loose = await make('K2', 5000, { measure: 'KG' }), free = await make('K3', 0, { trackInventory: false }), o = await order(c, [{ ...box, quantity: 24, unitPrice: 1200, pack: { name: 'Box', size: 12 } }, { ...loose, measure: 'KG', quantity: 1500, unitPrice: 200 }, { ...free, quantity: 2, unitPrice: 50 }]); assert.deepEqual([o.total, await shelf(box), await shelf(loose), await shelf(free)], [2800, [30, 24], [5000, 1500], [0, 0]])
    await assert.rejects(send(o.id, [6]), key('deliveries.err.pack')); const { invoice } = await send(o.id, [12, 500, 1], { now: true }); assert.equal(invoice!.total, 1350); assert.deepEqual([await shelf(box), await shelf(loose)], [[18, 12], [4500, 1000]])
    await db.product.update({ where: { id: loose.productId }, data: { trackInventory: false } }); await endOrder(ME, 'ORDER', o.id, 'stop'); assert.deepEqual([await shelf(box), await shelf(loose)], [[18, 0], [4500, 0]], 'nothing stays set aside, whatever changed since')
  }))
  it('over the limit is asked at the order and at the delivery', inA(async () => {
    const c = await customer('Limit'); await saveTerms(ME, c, { days: 10, limit: 1000 }); const work = [{ description: 'Work', quantity: 2, unitPrice: 600 }], over = (e: unknown) => key('invoices.err.limit')(e) && (e as { code?: string }).code === 'OVER_LIMIT'
    await assert.rejects(order(c, work), over); const draft = await order(c, work, { confirm: false }); await assert.rejects(confirmOrder(ME, draft.id, {}), over); await confirmOrder(ME, draft.id, { anyway: true })
    const { invoice } = await send(draft.id, [1], { now: true }); assert.equal(day(invoice!.dueOn), addDays(await companyToday(), 10)); await assert.rejects(send(draft.id, [1]), over); await send(draft.id, [1], { anyway: true })
  }))
})

describe('quotes', () => {
  it('yes makes one order at the quoted prices, however many press it; the quote stays as sent', inA(async () => {
    const c = await customer('Quoted'), x = await make('Q1', 5), q = await quote(c, [{ ...x, quantity: 2, unitPrice: 777, vat: true }]); assert.match(q.number, /^QT-\d{5}$/); assert.deepEqual(await shelf(x), [5, 0]); assert.equal((await orderPage('QUOTE', q.id))!.lines[0].short, 0, 'a quote waits for no stock'); assert.equal(day(q.wantedOn!), addDays(await companyToday(), 14))
    await db.product.update({ where: { id: x.productId }, data: { basePrice: 9999 } }); const all = await Promise.all([1, 2, 3].map(() => acceptQuote(ME, q.id))); assert.equal(new Set(all.map(a => a.order.id)).size, 1); assert.equal(all.filter(a => !a.again).length, 1)
    const made = await look(all[0].order.id); assert.deepEqual([made.state, made.order.total, made.order.vatAmount, made.lines[0].unitPrice, made.order.quote!.number], ['DRAFT', 1554, 154, 777, q.number]); await confirmOrder(ME, made.order.id, {}); assert.deepEqual(await shelf(x), [5, 2])
    await assert.rejects(saveOrder(ME, 'QUOTE', { ...input(c, [{ ...x, quantity: 1, unitPrice: 1 }]), version: 1 }, q.id), key('orders.err.ended')); assert.deepEqual((await list('QUOTE', 'accepted', c)).map(r => r.state), ['ACCEPTED'])
  }))
  it('no, taken back and expired; a quote is not an order', inA(async () => {
    const c = await customer('Lost'), work = [{ description: 'Work', quantity: 1, unitPrice: 100 }], a = await quote(c, work), b = await quote(c, work), old = await quote(c, work, { orderedOn: addDays(await companyToday(), -30), wantedOn: addDays(await companyToday(), -1) })
    await endOrder(ME, 'QUOTE', a.id, '', true); await assert.rejects(endOrder(ME, 'QUOTE', b.id, ''), UserError); await endOrder(ME, 'QUOTE', b.id, 'our mistake'); await assert.rejects(acceptQuote(ME, a.id), key('orders.err.ended')); assert.deepEqual((await list('QUOTE', 'lost', c)).map(r => r.state).sort(), ['CANCELLED', 'DECLINED'])
    assert.deepEqual((await list('QUOTE', 'expired', c)).map(r => [r.id, r.state]), [[old.id, 'EXPIRED']]); assert.deepEqual(await list('QUOTE', 'open', c), []); assert.equal((await acceptQuote(ME, old.id)).order.status, 'DRAFT', 'staff may still honour it')
    for (const act of [() => confirmOrder(ME, b.id, {}), () => holdAgain(b.id), () => sendDelivery(ME, { orderId: b.id, clientRef: ref(), lines: [{ id: 'x', quantity: 1 }] })]) await assert.rejects(act(), key('orders.err.gone')); assert.equal(await orderPage('ORDER', b.id), null)
    await assert.rejects(quote(c, work, { wantedOn: '2020-01-01' }), key('quotes.err.until')); await assert.rejects(quote(c, work, { total: 5 }), key('invoices.err.changed'))
  }))
})

it('the database refuses what the code never does', inA(async () => {
  const c = await customer('Rules'), x = await make('R1', 5), o = await order(c, [{ ...x, quantity: 3, unitPrice: 100 }]), { delivery } = await send(o.id, [2], { now: true }), [line] = await lineIds(o.id)
  for (const q of [`DELETE FROM "SalesOrder" WHERE id = '${o.id}'`, `UPDATE "SalesOrder" SET number = 'X' WHERE id = '${o.id}'`, `UPDATE "SalesOrder" SET status = 'DRAFT' WHERE id = '${o.id}'`, `DELETE FROM "SalesOrderLine" WHERE id = '${line}'`, `UPDATE "SalesOrderLine" SET delivered = 4 WHERE id = '${line}'`, `UPDATE "SalesDelivery" SET status = 'OUT', "doneAt" = NULL, "invoiceId" = NULL WHERE id = '${delivery.id}'`, `DELETE FROM "SalesDelivery" WHERE id = '${delivery.id}'`, `UPDATE "SalesDeliveryLine" SET quantity = 1`, `INSERT INTO "SalesDeliveryLine" (id, "deliveryId", "orderLineId", quantity) VALUES ('z', '${delivery.id}', '${line}', 1)`, `UPDATE "Product" SET measure = 'KG' WHERE id = '${x.productId}'`]) await assert.rejects(sql(q), q)
  await endOrder(ME, 'ORDER', o.id, 'done'); await assert.rejects(sql(`UPDATE "SalesOrder" SET notes = 'x' WHERE id = '${o.id}'`)); await assert.rejects(sql(`UPDATE "SalesOrderLine" SET reserved = 1 WHERE id = '${line}'`))
}))
it('a location with orders can’t be closed or deleted', inA(async () => {
  const { id } = await createLocation(readLocation({ name: 'Corner' })), x = await make('L1'), o = await order(await customer('Place'), [{ ...x, quantity: 1, unitPrice: 100 }], { locationId: id }), off = () => updateLocation(id, readLocation({ name: 'Corner', active: false }))
  await assert.rejects(deleteLocation(id), key('locations.err.used')); await assert.rejects(off(), key('locations.err.offBusy')); await endOrder(ME, 'ORDER', o.id, 'closing'); await off(); await assert.rejects(deleteLocation(id), key('locations.err.used'))
}))
it('returns are listed from invoices, and found', inA(async () => {
  const c = await customer('Returns'), x = await make('T1', 5), o = await order(c, [{ ...x, quantity: 3, unitPrice: 100 }]), { invoice } = await send(o.id, [3], { now: true }), [l] = await db.customerInvoiceLine.findMany({ where: { invoiceId: invoice!.id } })
  const { note } = await createCreditNote(ME, invoice!.id, { clientRef: ref(), reason: 'broken', goods: true, lines: [{ id: l.id, quantity: 1 }] }); assert.deepEqual(await shelf(x), [3, 0])
  assert.deepEqual((await returnList({ q: note.number, page: 1, size: 9 })).rows.map(r => [r.kind, r.from, r.total, r.goods, r.customer]), [['credit', invoice!.number, 100, true, 'Returns']]); assert.equal((await returnList({ q: 'nothing', page: 1, size: 9 })).total, 0); await assert.rejects(voidInvoice(ME, invoice!.id, 'too late'), key('invoices.err.credited'))
}))
it('company B reaches none of it', async () => {
  let ids = { order: '', quote: '', delivery: '', driver: '', customer: '' }
  await runAsCompany(world.a, async () => { const c = await customer('Mine'), o = await order(c, [{ description: 'Work', quantity: 2, unitPrice: 100 }]); ids = { customer: c, order: o.id, quote: (await quote(c, [{ description: 'Work', quantity: 1, unitPrice: 100 }])).id, delivery: (await send(o.id, [1])).delivery.id, driver: (await saveDriver(null, { name: 'Mine' })).id } })
  await runAsCompany(world.b, async () => {
    assert.equal(await orderPage('ORDER', ids.order), null); assert.equal(await deliveryPage(ids.delivery), null); assert.deepEqual([(await list('ORDER', 'all')).length, (await list('QUOTE', 'all')).length, (await deliveryList({ q: '', view: 'all', driverId: '', page: 1, size: 9 })).total, (await returnList({ q: '', page: 1, size: 9 })).total], [0, 0, 0, 0])
    for (const act of [() => confirmOrder(ME, ids.order, {}), () => endOrder(ME, 'ORDER', ids.order, 'because'), () => acceptQuote(ME, ids.quote), () => holdAgain(ids.order), () => sendDelivery(ME, { orderId: ids.order, clientRef: ref(), lines: [{ id: 'x', quantity: 1 }] })]) await assert.rejects(act(), key('orders.err.gone'))
    for (const act of [() => deliveryArrived(ME, ids.delivery, {}), () => deliveryBack(ME, ids.delivery, 'because'), () => giveToDriver(ids.delivery, '')]) await assert.rejects(act(), key('deliveries.err.gone')); await assert.rejects(saveDriver(ids.driver, { name: 'Taken' }), key('drivers.err.gone')); await assert.rejects(order(ids.customer, [{ description: 'Work', quantity: 1, unitPrice: 100 }]), key('customers.err.gone'))
  })
})
