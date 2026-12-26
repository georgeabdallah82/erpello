import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { deleteLocation, readLocation, updateLocation } from '@/lib/locations'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, deleteProducts, updateProduct } from '@/lib/products'
import { cancelOrder, finishOrder, placeOrder, receiveOrder, reopenOrder, saveOrder } from '@/lib/purchase-orders'
import { costOf, draftOrders, whatToReorder } from '@/lib/reorder'
import { adjustStock, type Unit } from '@/lib/stock'
import { createSupplier, deleteSupplier, readSupplier, supplierList, updateSupplier } from '@/lib/suppliers'
import { saveTransfer, sendTransfer } from '@/lib/transfers'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => {
  for (const [id, name, isDefault] of [['shop', 'Shop', true], ['store', 'Warehouse', false]] as const) await db.storeLocation.create({ data: { id, name, handle: id, isDefault } })
  await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods', vatBps: 1100 } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const product = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more })
const make = async (sku: string, more: object = {}): Promise<Unit> => ({ productId: (await createProduct(product(sku, more))).id, variantId: null })
const sql = (q: string) => admin(q, world.a.databaseUrl)
const seen = (o: { updatedAt: Date }) => o.updatedAt.toISOString()
const onHand = async (u: Unit, locationId = 'shop') => (await db.inventoryItem.findFirst({ where: { ...u, locationId } }))?.quantity ?? 0
const draft = (lines: object[], more: object = {}) => saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 11, lines, ...more })
const placed = async (lines: object[], more: object = {}) => { const o = await draft(lines, more); return placeOrder(o.id, seen(o)) }
const items = async (id: string) => new Map((await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } })).map(i => [i.productId, i]))

describe('suppliers', () => {
  it('are one by name whatever the capitals and spaces, wherever the product was saved', inA(async () => {
    const a = await make('SUP1', { vendor: 'Tripoli  Soap' }), b = await make('SUP2', { vendor: ' TRIPOLI SOAP' }), names = async () => (await db.product.findMany({ where: { sku: { startsWith: 'SUP' } }, orderBy: { sku: 'asc' } })).map(p => p.vendor)
    assert.deepEqual(await names(), ['Tripoli Soap', 'Tripoli Soap'])
    await sql(`UPDATE "Product" SET vendor = 'tripoli soap' WHERE sku = 'SUP2'`); assert.deepEqual(await names(), ['Tripoli Soap', 'Tripoli Soap'])
    const s = (await db.supplier.findMany({ where: { name: { contains: 'tripoli', mode: 'insensitive' } } })); assert.equal(s.length, 1)
    await assert.rejects(createSupplier(readSupplier({ name: 'TRIPOLI soap' })), key('suppliers.err.taken')); await assert.rejects(updateSupplier(s[0].id, readSupplier({ name: 'bekaa foods' })), key('suppliers.err.taken'))
    // Renamed everywhere; a product page open since before can't bring the old name back.
    const before = seen(await db.product.findUniqueOrThrow({ where: { id: a.productId } })); await updateSupplier(s[0].id, readSupplier({ name: 'Mina Soap' })); assert.deepEqual(await names(), ['Mina Soap', 'Mina Soap'])
    await assert.rejects(updateProduct(a.productId, product('SUP1', { vendor: 'Tripoli Soap' }), before), UserError); assert.equal(await db.supplier.count({ where: { name: 'Tripoli Soap' } }), 0)
    await assert.rejects(deleteSupplier(s[0].id), key('suppliers.err.used')); await deleteProducts([a.productId, b.productId]); await deleteSupplier(s[0].id); await assert.rejects(deleteSupplier(s[0].id), key('suppliers.err.gone'))
  }))
  it('two people saving a new name at once make one supplier', inA(async () => {
    await Promise.all(['a', 'b', 'c', 'd'].map((c, i) => make(`RACE${i}`, { vendor: i % 2 ? 'Zahle Mills' : 'ZAHLE MILLS' }))); assert.equal(await db.supplier.count({ where: { name: { equals: 'zahle mills', mode: 'insensitive' } } }), 1)
    const made = await Promise.allSettled([1, 2, 3].map(() => createSupplier(readSupplier({ name: 'Once Only' })))); assert.equal(made.filter(r => r.status === 'fulfilled').length, 1); assert.ok(made.every(r => r.status === 'fulfilled' || key('suppliers.err.taken')(r.reason)))
    assert.equal((await supplierList({ q: 'zahle', page: 1, size: 50 })).rows[0]._count.products, 4)
  }))
})

describe('purchase orders', () => {
  it('arrive in parts: stock, cost, VAT, lots and what is still to come', inA(async () => {
    const u = await make('PART'), v = await make('PART2'), o = await placed([{ ...u, quantity: 10, unitCost: 355 }, { ...v, quantity: 4, unitCost: 0 }]); assert.match(o.number, /^PO-\d{5}$/); assert.equal(o.totalCost, 3550); assert.equal(await onHand(u), 0, 'ordering moves nothing')
    const at = await items(o.id), first = await receiveOrder(ME, o.id, { seen: seen(o), reference: 'INV 7', lines: [{ id: at.get(u.productId)!.id, quantity: 3, lot: 'L1', expiresOn: '2027-03-31' }, { id: at.get(v.productId)!.id, quantity: 0 }] })
    assert.equal(first.order.status, 'PARTIALLY_RECEIVED'); assert.equal(await onHand(u), 3); assert.deepEqual([first.receipt.goodsTotal, first.receipt.vatAmount, first.receipt.reference], [1065, 117, 'INV 7'])
    const [move] = await db.inventoryMovement.findMany({ where: { referenceId: `purchase:${first.receipt.id}` } }); assert.deepEqual([move.type, move.quantity, move.unitCost, move.actorId], ['RECEIPT', 3, 355, ME])
    const [batch] = await db.stockBatch.findMany({ where: u }); assert.deepEqual([batch.lot, batch.remaining, batch.expiresOn?.toISOString().slice(0, 10)], ['L1', 3, '2027-03-31'])
    const rest = [{ id: at.get(u.productId)!.id, quantity: 7 }, { id: at.get(v.productId)!.id, quantity: 4 }]
    await assert.rejects(receiveOrder(ME, o.id, { seen: seen(o), lines: rest }), key('purchases.err.changed'), 'the older page')
    await assert.rejects(receiveOrder(ME, o.id, { seen: seen(first.order), lines: [{ ...rest[0], quantity: 8 }] }), key('purchases.err.more'))
    for (const action of [cancelOrder, reopenOrder]) await assert.rejects(action(o.id, seen(first.order)), key('purchases.err.changed'))
    const last = await receiveOrder(ME, o.id, { seen: seen(first.order), lines: rest }); assert.equal(last.order.status, 'RECEIVED'); assert.ok(last.order.receivedAt); assert.deepEqual([await onHand(u), await onHand(v)], [10, 4])
    assert.equal((await db.inventoryMovement.findFirst({ where: { inventory: v } }))!.unitCost, 0, 'free goods cost zero, not nothing known')
    assert.equal(await costOf(u), 355); assert.equal(await costOf(v), null, 'free goods are no price to go by')
  }))
  it('the same delivery saved twice at once is received once', inA(async () => {
    const u = await make('TWICE'), o = await placed([{ ...u, quantity: 5, unitCost: 100 }]), id = (await items(o.id)).get(u.productId)!.id
    const both = await Promise.allSettled([1, 2, 3].map(() => receiveOrder(ME, o.id, { seen: seen(o), lines: [{ id, quantity: 2 }] }))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.ok(both.every(r => r.status === 'fulfilled' || key('purchases.err.changed')(r.reason)))
    assert.equal(await onHand(u), 2); assert.equal(await db.purchaseReceipt.count({ where: { purchaseOrderId: o.id } }), 1)
    const now = await db.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } }), done = await finishOrder(o.id, seen(now)); assert.equal(done.missing, 3); assert.equal(done.order.status, 'RECEIVED'); assert.equal(await onHand(u), 2)
    await assert.rejects(receiveOrder(ME, o.id, { seen: seen(done.order), lines: [{ id, quantity: 1 }] }), key('purchases.err.changed'))
  }))
  it('a draft changes freely; a placed one goes back to a draft first', inA(async () => {
    const u = await make('EDIT'), o = await draft([{ ...u, quantity: 1 }], { supplierId: '' }); await assert.rejects(placeOrder(o.id, seen(o)), key('suppliers.err.choose'))
    const b = await saveOrder(ME, o.id, { supplierId: 'sup', locationId: 'store', lines: [{ ...u, quantity: 6 }], seen: seen(o) }); await assert.rejects(placeOrder(b.id, seen(b)), key('purchases.err.noCost')); await assert.rejects(saveOrder(ME, o.id, { supplierId: 'sup', locationId: 'shop', lines: [{ ...u, quantity: 9 }], seen: seen(o) }), key('purchases.err.changed'))
    const c = await placeOrder(b.id, seen(await saveOrder(ME, o.id, { supplierId: 'sup', locationId: 'store', vatPercent: 5, expectedOn: '2027-01-15', lines: [{ ...u, quantity: 6, unitCost: 250 }], seen: seen(b) }))); assert.equal(c.totalCost, 1500)
    await assert.rejects(saveOrder(ME, o.id, { supplierId: 'sup', locationId: 'store', lines: [{ ...u, quantity: 7, unitCost: 1 }], seen: seen(c) }), key('purchases.err.changed'))
    const d = await reopenOrder(o.id, seen(c)); assert.deepEqual([d.status, d.orderedAt], ['DRAFT', null]); const e = await cancelOrder(o.id, seen(d)); assert.equal(e.status, 'CANCELLED'); await assert.rejects(placeOrder(o.id, seen(e)), key('purchases.err.changed'))
  }))
  it('refuses what is wrong, and saves nothing of it', inA(async () => {
    const u = await make('WRONG'), free = await make('SERVICE', { trackInventory: false }), o = await placed([{ ...u, quantity: 5, unitCost: 100 }]), id = (await items(o.id)).get(u.productId)!.id, receive = (more: object) => receiveOrder(ME, o.id, { seen: seen(o), lines: [{ id, quantity: 1 }], ...more })
    await assert.rejects(draft([{ ...free, quantity: 1 }]), key('stock.err.notCounted')); await assert.rejects(draft([{ productId: 'x', quantity: 1 }]), key('stock.err.item')); await assert.rejects(draft([{ ...u, quantity: 1 }], { locationId: 'x' }), key('locations.err.choose')); await assert.rejects(draft([{ ...u, quantity: 1 }], { supplierId: 'x' }), key('suppliers.err.choose'))
    for (const [more, error] of [[{ lines: [] }, 'purchases.err.nothing'], [{ lines: [{ id, quantity: 0 }] }, 'purchases.err.nothing'], [{ lines: [{ id, quantity: 1 }, { id, quantity: 1 }] }, 'error.invalid'], [{ lines: [{ id: 'x', quantity: 1 }] }, 'purchases.err.changed'], [{ lines: [{ id, quantity: 1, expiresOn: '2027-01-01' }] }, 'batches.err.lot'], [{ receivedOn: '2099-01-01' }, 'batches.err.future'], [{ receivedOn: 'soon' }, 'batches.err.date'], [{ lines: [{ id, quantity: 1.5 }] }, 'stock.err.count']] as const) await assert.rejects(receive(more), key(error), error)
    await db.accountingPeriodClose.create({ data: { month: '2026-01', closedAt: new Date() } }); await assert.rejects(receive({ receivedOn: '2026-01-31' }), key('purchases.err.closed')); assert.equal(await onHand(u), 0)
    assert.equal(await db.purchaseReceipt.count({ where: { purchaseOrderId: o.id } }), 0)
    // The supplier, the location and the product stay while an order needs them.
    await assert.rejects(updateSupplier('sup', readSupplier({ name: 'Bekaa Foods', active: false })), key('suppliers.err.offOpen')); await assert.rejects(deleteSupplier('sup'), key('suppliers.err.used')); await assert.rejects(deleteLocation('store'), UserError)
    const w = await placed([{ ...u, quantity: 1, unitCost: 1 }], { locationId: 'store' }); await assert.rejects(updateLocation('store', readLocation({ name: 'Warehouse', active: false })), key('locations.err.offBusy')); await cancelOrder(w.id, seen(w))
    assert.equal((await deleteProducts([u.productId])).deleted?.length ?? 0, 0); assert.ok(await db.product.findUnique({ where: { id: u.productId } }))
  }))
  it('the database refuses to rewrite an order or a delivery', inA(async () => {
    const u = await make('RULES'), o = await placed([{ ...u, quantity: 5, unitCost: 100 }]), item = (await items(o.id)).get(u.productId)!, { receipt } = await receiveOrder(ME, o.id, { seen: seen(o), lines: [{ id: item.id, quantity: 2 }] }), on = `WHERE id = '${o.id}'`
    for (const [q, error] of [[`DELETE FROM "PurchaseOrder" ${on}`, /never deleted/], [`UPDATE "PurchaseOrder" SET "totalCost" = 1 ${on}`, /cannot change/], [`UPDATE "PurchaseOrder" SET status = 'DRAFT' ${on}`, /has arrived/], [`UPDATE "PurchaseOrder" SET status = 'CANCELLED' ${on}`, /has arrived/], [`UPDATE "PurchaseOrder" SET number = 'X' ${on}`, /cannot change/],
      [`UPDATE "PurchaseOrderItem" SET "quantityReceived" = 5 WHERE id = '${item.id}'`, /cannot change/], [`UPDATE "PurchaseOrderItem" SET "unitCost" = 1, "totalCost" = 5 WHERE id = '${item.id}'`, /cannot change/], [`DELETE FROM "PurchaseOrderItem" WHERE id = '${item.id}'`, /cannot change/],
      [`UPDATE "PurchaseReceipt" SET "goodsTotal" = 1 WHERE id = '${receipt.id}'`, /never changed/], [`DELETE FROM "PurchaseReceiptLine" WHERE "receiptId" = '${receipt.id}'`, /never changed/],
      [`INSERT INTO "PurchaseReceiptLine" (id, "receiptId", "orderItemId", "productId", quantity, "unitCost") VALUES ('x', '${receipt.id}', '${item.id}', '${u.productId}', 4, 100)`, /counts/], [`INSERT INTO "PurchaseReceiptLine" (id, "receiptId", "orderItemId", "productId", quantity, "unitCost") VALUES ('x', '${receipt.id}', '${item.id}', '${u.productId}', 1, 99)`, /at its cost/],
      [`INSERT INTO "PurchaseOrder" (id, number, status, "updatedAt") VALUES ('x', 'X', 'ORDERED', now())`, /who_and_where/]] as const) await assert.rejects(sql(q), error, q)
  }))
})

describe('what to reorder', () => {
  it('makes one draft for each supplier at the last cost paid, and then has nothing left to buy', inA(async () => {
    const low = await make('LOW', { vendor: 'Bekaa Foods' }), none = await make('NOSUP', { costPrice: null }), fast = await make('FAST', { vendor: 'Bekaa Foods' }), off = await make('ARCH', { vendor: 'Bekaa Foods' }), get = async () => new Map((await whatToReorder(30)).map(r => [r.sku, r]))
    for (const [u, n] of [[low, 2], [none, 1], [fast, 40], [off, 1]] as const) await adjustStock(ME, { unit: u, locationId: 'shop', kind: 'add', quantity: n, reason: 'start', seen: 0 })
    await db.product.update({ where: { id: off.productId }, data: { status: 'ARCHIVED' } })
    // Sixty sold in the last month, two of them came back; and an old sale that doesn't count.
    const { id: inventoryId } = (await db.inventoryItem.findFirst({ where: fast }))!; for (const [type, quantity, days] of [['SALE_FULFILLMENT', -60, 3], ['RETURN', 2, 2], ['SALE_FULFILLMENT', -500, 45]] as const) await db.inventoryMovement.create({ data: { inventoryId, type, quantity, createdAt: new Date(Date.now() - days * 86_400_000) } })
    const list = await get(); assert.deepEqual(['LOW', 'NOSUP', 'FAST'].map(k => [list.get(k)!.suggested, list.get(k)!.cost, list.get(k)!.supplier]), [[4, 400, 'Bekaa Foods'], [5, null, null], [18, 400, 'Bekaa Foods']]); assert.equal(list.get('FAST')!.daysLeft, 20); assert.ok(!list.has('ARCH'))
    // On its way between two locations is not gone.
    const t = await saveTransfer(null, { fromId: 'shop', toId: 'store', lines: [{ ...fast, quantity: 40 }] }); await sendTransfer(ME, t.id, seen(t)); assert.equal((await get()).get('FAST')!.suggested, 18)
    const lines = ['LOW', 'NOSUP', 'FAST'].map(k => list.get(k)!).map(r => ({ productId: r.productId, variantId: r.variantId, quantity: r.suggested, coming: r.sku === 'FAST' ? 40 : 0 }))
    const both = await Promise.allSettled([1, 2].map(() => draftOrders(ME, lines))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1, 'two people pressing at once order once'); assert.ok(both.every(r => r.status === 'fulfilled' || key('reorder.err.moved')(r.reason)))
    const made = both.flatMap(r => (r.status === 'fulfilled' ? r.value : [])), orders = await db.purchaseOrder.findMany({ where: { id: { in: made.map(m => m.id) } }, include: { items: true } }); assert.equal(orders.length, 2)
    const mine = orders.find(o => o.supplierId === 'sup')!, other = orders.find(o => !o.supplierId)!; assert.deepEqual([mine.status, mine.locationId, mine.vatBps, mine.totalCost, mine.items.length], ['DRAFT', 'shop', 1100, 22 * 400, 2]); assert.equal(other.items[0].unitCost, null)
    const after = await get(); for (const k of ['LOW', 'NOSUP', 'FAST']) assert.ok(!after.has(k), k)
    await assert.rejects(draftOrders(ME, [{ productId: 'x', quantity: 1, coming: 0 }]), key('stock.err.item'))
  }))
})

describe('company B and the buying of company A', () => {
  it('finds none of it, and can change none of it', async () => {
    const { id, at, item, supplier } = await runAsCompany(world.a, async () => { const u = await make('SECRET', { vendor: 'Only of A' }), o = await placed([{ ...u, quantity: 5, unitCost: 100 }]); return { id: o.id, at: seen(o), item: (await items(o.id)).get(u.productId)!, supplier: (await db.supplier.findUniqueOrThrow({ where: { name: 'Only of A' } })).id } })
    await runAsCompany(world.b, async () => {
      assert.equal(await db.purchaseOrder.count(), 0); assert.deepEqual((await supplierList({ q: '', page: 1, size: 50 })).rows.map(r => r.id), ['sup']); assert.deepEqual(await whatToReorder(30), []); assert.equal(await costOf({ productId: item.productId, variantId: null }), null)
      for (const act of [placeOrder, reopenOrder, cancelOrder, finishOrder]) await assert.rejects(act(id, at), key('purchases.err.gone')); await assert.rejects(receiveOrder(ME, id, { seen: at, lines: [{ id: item.id, quantity: 1 }] }), key('purchases.err.gone')); await assert.rejects(saveOrder(ME, null, { supplierId: supplier, locationId: 'shop', lines: [{ productId: item.productId, quantity: 1 }] }), key('suppliers.err.choose'))
      await assert.rejects(updateSupplier(supplier, readSupplier({ name: 'Mine now' })), key('suppliers.err.gone')); await assert.rejects(deleteSupplier(supplier), key('suppliers.err.gone')); assert.ok(await companyToday())
    })
    await runAsCompany(world.a, async () => { assert.equal((await db.purchaseOrder.findUniqueOrThrow({ where: { id } })).status, 'ORDERED') })
  })
})
