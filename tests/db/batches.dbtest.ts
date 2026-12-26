import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { inStoreCode, isInStoreCode } from '@/lib/barcode-codes'
import { giveBarcodes, labelItems } from '@/lib/barcodes'
import { batchList, changeBatch, companyToday, deleteBatch, recordBatch, writeOffBatch, type View } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, updateProduct } from '@/lib/products'
import { adjustStock, type Unit } from '@/lib/stock'
import { countItem, postTake, startTake } from '@/lib/stock-takes'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', TODAY = '2026-12-26'
const world = twoCompanies(async () => {
  for (const [id, name, isDefault] of [['shop', 'Shop', true], ['store', 'Warehouse', false]] as const) await db.storeLocation.create({ data: { id, name, handle: id, isDefault } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const make = async (sku: string, more: object = {}): Promise<Unit> => ({ productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null })
const change = async (unit: Unit, kind: string, quantity: number, locationId = 'shop') => adjustStock(ME, { unit, locationId, kind, quantity, reason: 'for the test', seen: (await db.inventoryItem.findFirst({ where: { ...unit, locationId } }))?.quantity ?? 0 })
const record = (unit: Unit, lot: string, expiresOn: string | null, quantity: unknown, more: object = {}) => recordBatch(ME, { unit, locationId: 'shop', lot, expiresOn, receivedOn: '2026-01-01', quantity, note: '', ...more })
const left = async (u: Unit, at = 'shop') => Object.fromEntries((await db.stockBatch.findMany({ where: { ...u, locationId: at } })).map(b => [b.lot, b.remaining]))
const sql = (q: string) => admin(q, world.a.databaseUrl)
const list = async (q: string, view: View = 'open') => (await batchList({ q, locationId: '', view, today: TODAY, page: 1, size: 50 }))

describe('batches', () => {
  it('stock that leaves comes from what is in no batch, then from what expires first; new stock never fills an old lot', inA(async () => {
    const u = await make('FEFO'); await change(u, 'add', 25)
    await record(u, 'MAR', '2027-03-31', 10); await record(u, 'NONE', null, 5); await record(u, 'JAN', '2027-01-31', 8)
    await change(u, 'remove', 2); assert.deepEqual(await left(u), { MAR: 10, NONE: 5, JAN: 8 }, 'two were in no batch')
    await change(u, 'damage', 9); assert.deepEqual(await left(u), { MAR: 9, NONE: 5, JAN: 0 })
    await change(u, 'add', 50); assert.deepEqual(await left(u), { MAR: 9, NONE: 5, JAN: 0 }, 'the sold-out lot stays sold out')
    await change(u, 'count', 0); assert.deepEqual(await left(u), { MAR: 0, NONE: 0, JAN: 0 })
  }))
  it('a stock take that finds fewer takes them from the batches too', inA(async () => {
    const u = await make('TAKE'); await change(u, 'add', 6); await record(u, 'A', '2027-01-01', 3); await record(u, 'B', '2027-02-01', 3)
    const take = await startTake(ME, { locationId: 'shop' }); await countItem(ME, take.id, u, 2); await postTake(ME, take.id); assert.deepEqual(await left(u), { A: 0, B: 2 })
  }))
  it('holds only what is on the shelf, also when two people record at once', inA(async () => {
    const u = await make('FULL'); await change(u, 'add', 5)
    const both = await Promise.allSettled(['X', 'Y', 'Z'].map(lot => record(u, lot, null, 4))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.ok(both.every(r => r.status === 'fulfilled' || key('batches.err.tooMany')(r.reason)))
    for (const [lot, day, n, more, error] of [['', null, 1, {}, 'batches.err.lot'], ['L', '2027-02-30', 1, {}, 'batches.err.date'], ['L', 'soon', 1, {}, 'batches.err.date'], ['L', null, 0, {}, 'stock.err.quantity'], ['L', null, 1, { receivedOn: '2099-01-01' }, 'batches.err.future'], ['L', null, 1, { locationId: 'x' }, 'locations.err.choose']] as const) await assert.rejects(record(u, lot, day, n, more), key(error), error)
    await assert.rejects(sql(`UPDATE "StockBatch" SET "receivedQty" = 9 WHERE "productId" = '${u.productId}'`), /cannot change/)
    await assert.rejects(sql(`INSERT INTO "StockBatch" SELECT gen_random_uuid(), "inventoryId", "productId", "variantId", "locationId", lot, "expiresOn", "receivedQty", "receivedOn", note, null, now(), null, null, 0, 4 FROM "StockBatch" WHERE "productId" = '${u.productId}'`), /cannot hold more/)
    await assert.rejects(sql(`DELETE FROM "InventoryItem" WHERE "productId" = '${u.productId}'`), /never changed|foreign key/)
  }))
  it('is written off in part, then whole: only that batch, a loss at cost, and then it is final', inA(async () => {
    const u = await make('OFF'); await change(u, 'add', 10); const old = await record(u, 'OLD', '2026-01-31', 6); await record(u, 'NEW', '2026-01-15', 4)
    await assert.rejects(writeOffBatch(ME, old.id, { quantity: 7, reason: 'Expired' }), key('batches.err.most')); await assert.rejects(writeOffBatch(ME, old.id, { quantity: 1, reason: '' }), key('stock.err.reason'))
    await writeOffBatch(ME, old.id, { quantity: 2, reason: 'Broken' }); assert.deepEqual(await left(u), { OLD: 4, NEW: 4 })
    const { id } = (await db.inventoryItem.findFirst({ where: u }))!; await db.inventoryItem.update({ where: { id }, data: { reserved: 5 } })
    await assert.rejects(writeOffBatch(ME, old.id, { quantity: 4, reason: 'Expired' }), key('stock.err.short'), 'five are promised to customers'); assert.deepEqual(await left(u), { OLD: 4, NEW: 4 }); await db.inventoryItem.update({ where: { id }, data: { reserved: 0 } })
    const twice = await Promise.allSettled([1, 2].map(() => writeOffBatch(ME, old.id, { quantity: 4, reason: 'Expired' }))); assert.equal(twice.filter(r => r.status === 'fulfilled').length, 1)
    assert.deepEqual(await left(u), { OLD: 0, NEW: 4 }); assert.equal((await db.inventoryItem.findFirst({ where: u }))!.quantity, 4)
    assert.deepEqual((await db.inventoryMovement.findMany({ where: { referenceId: `batch:${old.id}` }, orderBy: { createdAt: 'asc' } })).map(m => [m.type, m.quantity, m.unitCost, m.reason]), [['DAMAGE', -2, 400, 'Broken'], ['DAMAGE', -4, 400, 'Expired']])
    await assert.rejects(deleteBatch(old.id), key('batches.err.closed')); await assert.rejects(sql(`DELETE FROM "StockBatch" WHERE id = '${old.id}'`), /closed/)
  }))
  it('can be corrected or deleted without touching the stock, unless it changed meanwhile', inA(async () => {
    const u = await make('EDIT'); await change(u, 'add', 10); const b = await record(u, 'TYPO', '2027-01-01', 6), edit = (remaining: number, seen: number) => changeBatch(b.id, { lot: 'RIGHT', expiresOn: '', note: 'x', remaining, seen })
    await edit(3, 6); await assert.rejects(edit(2, 6), key('batches.err.moved')); await assert.rejects(edit(7, 3), key('batches.err.most')); assert.deepEqual(await left(u), { RIGHT: 3 })
    await deleteBatch(b.id); assert.deepEqual(await left(u), {}); await assert.rejects(deleteBatch(b.id), key('batches.err.gone')); assert.equal((await db.inventoryItem.findFirst({ where: u }))!.quantity, 10)
  }))
  it('travels with a transfer, comes back when it is sent back, and keeps the earliest dates when some are missing', inA(async () => {
    const u = await make('MOVE'); await change(u, 'add', 12); await record(u, 'EARLY', '2027-01-10', 5); const late = await record(u, 'LATE', '2027-06-10', 5)
    const send = async (quantity: number) => { const t = await saveTransfer(null, { fromId: 'shop', toId: 'store', lines: [{ ...u, quantity }] }); return sendTransfer(ME, t.id, t.updatedAt.toISOString()) }
    const back = await send(9); assert.deepEqual(await left(u), { EARLY: 0, LATE: 3 }); await cancelTransfer(ME, back.id, back.updatedAt.toISOString()); assert.deepEqual(await left(u), { EARLY: 5, LATE: 5 })
    const go = await send(9), [line] = await db.inventoryTransferItem.findMany({ where: { transferId: go.id } }) // 2 loose, 5 early, 2 late
    await assert.rejects(sql(`UPDATE "InventoryTransferItem" SET batches = null WHERE id = '${line.id}'`), /cannot change/)
    await receiveTransfer(ME, go.id, { [line.id]: 6 }, go.updatedAt.toISOString()); assert.deepEqual([await left(u), await left(u, 'store')], [{ EARLY: 0, LATE: 3 }, { EARLY: 5, LATE: 1 }])
    const [there] = await db.stockBatch.findMany({ where: { ...u, locationId: 'store', lot: 'EARLY' } }); assert.equal(there.expiresOn!.toISOString().slice(0, 10), '2027-01-10')
    // Written off while some of it was on its way: what comes back keeps its lot and date.
    const again = await send(2); assert.deepEqual(await left(u), { EARLY: 0, LATE: 1 }); await writeOffBatch(ME, late.id, { quantity: 1, reason: 'Broken' }); await cancelTransfer(ME, again.id, again.updatedAt.toISOString())
    assert.deepEqual((await db.stockBatch.findMany({ where: { ...u, locationId: 'shop', lot: 'LATE' }, orderBy: { remaining: 'asc' } })).map(b => [b.remaining, !!b.closedAt]), [[0, true], [2, false]])
  }))
  it('lists what expires, by day where the company is; the last day is still good', inA(async () => {
    const u = await make('LIST'), free = await make('NOCOST', { costPrice: null }); await change(u, 'add', 50); await change(free, 'add', 5)
    for (const [lot, day] of [['L-past', '2026-12-25'], ['L-today', TODAY], ['L-30', '2027-01-25'], ['L-31', '2027-01-26'], ['L-90', '2027-03-26'], ['L-91', '2027-03-27'], ['L-none', null]] as const) await record(u, lot, day, 2)
    await record(free, 'L-free', '2026-01-01', 1)
    assert.deepEqual((await list('L-', 'soon')).rows.map(r => [r.lot, r.daysLeft, r.value]), [['L-free', -359, null], ['L-past', -1, 800], ['L-today', 0, 800], ['L-30', 30, 800], ['L-31', 31, 800], ['L-90', 90, 800]])
    const { rows, buckets } = await list('L-', 'expired'); assert.equal(rows.length, 2); assert.deepEqual(buckets.map(b => [b.bucket, b.pieces, b.value]), [['expired', 3, 800], ['d30', 4, 1600], ['d60', 2, 800], ['d90', 2, 800]])
    assert.deepEqual([(await list('L-')).total, (await list('Item LIST')).total, (await list('nothing here')).total], [8, 7, 0]); assert.match(await companyToday(), /^20\d\d-\d\d-\d\d$/)
    await change(free, 'remove', 5); assert.deepEqual((await db.inventoryMovement.findMany({ where: { inventory: free } })).map(m => m.unitCost), [null, null], 'nobody said what it cost: not the same as nothing')
  }))
})

describe('barcodes and labels', () => {
  it('gives each item without a barcode the next number, once, and never one in use', inA(async () => {
    await make('HAS', { barcode: '4006381333931' }); await make(inStoreCode(7)) // a SKU typed in our own range
    const units = [await make('B1'), await make('B2')], sized = await make('B3', { variants: [{ sku: 'B3-S', options: { Size: 'S' } }, { sku: 'B3-M', options: { Size: 'M' } }] })
    const { items } = await labelItems({ products: [...units, sized].map(u => u.productId) }); assert.deepEqual(items.map(i => [i.code, i.hasBarcode, i.price]).sort(), [['B1', false, 1000], ['B2', false, 1000], ['B3-M', false, 1000], ['B3-S', false, 1000]])
    const before = await db.product.findUniqueOrThrow({ where: { id: units[0].productId } })
    const all = (await Promise.all([1, 2, 3].map(() => giveBarcodes(items)))).flat(); assert.equal(all.length, 4); assert.equal(new Set(all.map(g => g.code)).size, 4); assert.ok(all.every(g => isInStoreCode(g.code) && g.code > inStoreCode(7)))
    assert.ok((await labelItems({ products: [sized.productId] })).items.every(i => i.hasBarcode)); assert.equal((await db.product.findUniqueOrThrow({ where: { id: sized.productId } })).barcode, null, 'its sizes have them')
    await assert.rejects(updateProduct(units[0].productId, readProduct({ name: 'Old page', sku: 'B1', basePrice: 1, status: 'ACTIVE' }), before.updatedAt.toISOString()), key('products.err.changed'))
    assert.deepEqual(await giveBarcodes(items), []); await assert.rejects(giveBarcodes([]), key('labels.err.none')); await assert.rejects(giveBarcodes('x'), key('labels.err.none'))
  }))
  it('collects everything in stock in a place, or without a barcode; 2,000 at once', inA(async () => {
    const u = await make('SHELF'); await change(u, 'add', 3, 'store')
    assert.deepEqual((await labelItems({ locationId: 'store' })).items.filter(i => i.productId === u.productId).map(i => i.onHand), [3]); assert.ok(!(await labelItems({ locationId: 'shop' })).items.some(i => i.productId === u.productId))
    await db.product.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({ id: `bulk-${i}`, name: `Bulk ${i}`, sku: `BULK-${i}`, slug: `bulk-${i}`, basePrice: 100, status: 'ACTIVE' as const })) })
    const { items, more } = await labelItems({ missing: true }); assert.deepEqual([items.length, more], [2000, true]); const started = Date.now(); assert.equal((await giveBarcodes(items)).length, 2000); assert.ok(Date.now() - started < 10_000)
  }))
})

describe('company B and the batches of company A', () => {
  it('cannot see, change, write off, delete, label or number anything of A\'s', async () => {
    const a = await runAsCompany(world.a, async () => { const u = await make('SECRET'); await change(u, 'add', 5); return { u, b: await record(u, 'SECRET-LOT', '2026-01-01', 5) } })
    await runAsCompany(world.b, async () => {
      assert.deepEqual([(await list('', 'all')).total, (await labelItems({ item: a.u })).items.length, (await labelItems({ products: [a.u.productId] })).items.length, await giveBarcodes([a.u])], [0, 0, 0, []])
      await assert.rejects(record(a.u, 'MINE', null, 1), key('stock.err.item')); await assert.rejects(writeOffBatch(ME, a.b.id, { quantity: 1, reason: 'mine now' }), key('batches.err.gone')); await assert.rejects(deleteBatch(a.b.id), key('batches.err.gone')); await assert.rejects(changeBatch(a.b.id, { lot: 'x', expiresOn: '', note: '', remaining: 1, seen: 5 }), key('batches.err.gone'))
    })
    await runAsCompany(world.a, async () => { assert.deepEqual(await left(a.u), { 'SECRET-LOT': 5 }); assert.equal((await db.product.findUniqueOrThrow({ where: { id: a.u.productId } })).barcode, null) })
  })
})
