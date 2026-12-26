import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { batchList, recordBatch, writeOffBatch, companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { translator, messagesFor } from '@/lib/i18n'
import { labelItems } from '@/lib/barcodes'
import { landedOf } from '@/lib/landed-server'
import type { Measure } from '@/lib/measures'
import { createBill, returnGoods, returnable, voidBill } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { applyImport, exportProducts, previewImport } from '@/lib/product-import'
import { readProduct } from '@/lib/product-input'
import { createProduct, duplicateProduct, updateProduct } from '@/lib/products'
import { finishOrder, placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { draftOrders } from '@/lib/reorder'
import { adjustStock, setLowLevel, type Unit } from '@/lib/stock'
import { findItems, stockLevels } from '@/lib/stock-list'
import { countItem, countSheet, importCounts, postTake, startTake, takeTotals, takeWeighed } from '@/lib/stock-takes'
import { stockValue, valueByPlace } from '@/lib/stock-value'
import { readTable } from '@/lib/table-file'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

type Item = Unit & { measure: Measure }
const ALL = { mode: 'all', asDraft: false, newCategories: false } as const
const db = guardWrites(prisma.db), ME = 'someone', t = translator(messagesFor('en'))
const world = twoCompanies(async () => {
  for (const [id, name] of [['shop', 'Shop'], ['depot', 'Depot']]) await db.storeLocation.create({ data: { id, name, handle: id, isDefault: id === 'shop' } })
  await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods' } })
})
const sql = (q: string) => admin(q, world.a.databaseUrl), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const value = async (q = '') => (await stockValue({ q, at: '', noCost: false }, 1, 1)).totals.value
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, async () => { await work(); assert.equal((await books()).stock, await value(), 'the books and the stock agree'); assert.equal((await syncBooks()).entries, 0) })
const input = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, status: 'ACTIVE', measure: 'KG', ...more })
const make = async (sku: string, costPrice: number | null = null, more: object = {}): Promise<Item> => ({ productId: (await createProduct(input(sku, { costPrice, ...more }))).id, variantId: null, measure: 'KG' })
const change = async (unit: Item, kind: string, quantity: number, locationId = 'shop') => adjustStock(ME, { unit, locationId, kind, quantity, reason: 'test change', seen: kind === 'count' ? (await db.inventoryItem.findFirst({ where: { productId: unit.productId, variantId: unit.variantId, locationId } }))?.quantity : undefined })
const cost = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).costPrice
const draft = (lines: object[]) => saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 0, lines })
const placed = async (...lines: object[]) => { const o = await draft(lines); return placeOrder(o.id, o.updatedAt.toISOString()) }
const items = (id: string) => db.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } })
const receive = async (id: string, ...quantities: number[]) => { const o = await db.purchaseOrder.findUniqueOrThrow({ where: { id } }), i = await items(id); return receiveOrder(ME, id, { seen: o.updatedAt.toISOString(), lines: i.map((x, n) => ({ id: x.id, quantity: quantities[n] ?? 0 })) }) }
const send = async (i: Item, quantity: number, fromId = 'shop', toId = 'depot') => { const x = await saveTransfer(null, { fromId, toId, lines: [{ ...i, quantity }] }); await sendTransfer(ME, x.id, x.updatedAt.toISOString()); return db.inventoryTransfer.findUniqueOrThrow({ where: { id: x.id }, include: { items: true } }) }

describe('goods counted in kilos', () => {
  it('thirty small amounts take the value down to nothing, with no cent left over', inA(async () => {
    const u = await make('G1', 333); await change(u, 'add', 3000); assert.equal(await value('G1'), 999)
    for (let i = 0; i < 30; i++) await change(u, 'remove', 100)
    assert.equal(await value('G1'), 0); const moves = await db.inventoryMovement.findMany({ where: { inventory: { productId: u.productId } } }); assert.equal(moves.reduce((n, m) => n + Number(m.value), 0), 0); assert.ok(moves.some(m => Number(m.value) === -33) && moves.some(m => Number(m.value) === -34), 'the odd cent falls on some of them')
  }))
  it('two shelves, a transfer that loses some, and one sent back', inA(async () => {
    const u = await make('G2', 777); await change(u, 'add', 1501); await change(u, 'add', 1001, 'depot'); assert.equal(await value('G2'), Math.round(2502 * .777))
    const way = await send(u, 700); assert.equal(await value('G2'), 1944); assert.equal((await books()).stock, await value())
    await receiveTransfer(ME, way.id, { [way.items[0].id]: 333 }, way.updatedAt.toISOString()); assert.equal(await value('G2'), Math.round(2135 * .777))
    const back = await send(u, 111); await cancelTransfer(ME, back.id, back.updatedAt.toISOString()); assert.equal(await value('G2'), 1659)
    assert.ok(Math.abs((await valueByPlace()).reduce((n, p) => n + p.value, 0) - await value()) <= 3)
  }))
  it('bought loose in parts: the bills add up to the order, and the average cost is per kilo', inA(async () => {
    const u = await make('G3'), o = await placed({ ...u, quantity: 2500, unitCost: 333 }); assert.equal(o.totalCost, 833); const parts: number[] = []; for (const n of [333, 1000, 1167]) parts.push((await receive(o.id, n)).receipt.goodsTotal)
    assert.equal(parts.reduce((a, b) => a + b), 833); assert.equal(await cost(u.productId), 333); await receive((await placed({ ...u, quantity: 7500, unitCost: 500 })).id, 7500); assert.equal(await cost(u.productId), Math.round((2500 * 333 + 3750_000) / 10_000))
  }))
  it('bought by the sack, and part of it goes back', inA(async () => {
    const SACK = { name: 'Sack', size: 12_500 }, u = await make('G4', null, { packs: [SACK] }), o = await placed({ ...u, quantity: 3, unitCost: 1999, pack: SACK }), [i] = await items(o.id); assert.deepEqual([i.quantityOrdered, i.unitCost, i.totalCost, i.measure], [37_500, 160, 5997, 'KG'])
    const { bill } = await receive(o.id, 20_250), line = (await returnable(bill!.id))!.lines[0], back = async (quantity: number) => (await returnGoods(ME, bill!.id, { clientRef: crypto.randomUUID(), reason: 'broken', lines: [{ id: line.id, quantity }] })).goods.total
    assert.equal(await back(750) + await back(19_500), bill!.total); await assert.rejects(back(1), (e: unknown) => e instanceof UserError && e.key === 'bills.err.left' && e.vars?.left === 0)
    await finishOrder(o.id, (await db.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).updatedAt.toISOString()); assert.equal(await value('G4'), 0)
  }))
  it('freight split by pieces: a kilo takes as much as a piece', inA(async () => {
    const u = await make('G5'), p = { productId: (await createProduct(input('G6', { measure: 'PIECE' }))).id, variantId: null, measure: 'PIECE' as const }, o = await placed({ ...u, quantity: 2500, unitCost: 400 }, { ...p, quantity: 5, unitCost: 100 }), i = await items(o.id), { receipt } = await receive(o.id, ...i.map(x => x.quantityOrdered))
    const freight = (by: string) => createBill(ME, { clientRef: crypto.randomUUID(), supplierId: 'sup', lines: [{ description: 'Freight', quantity: 1, unitCost: 750 }], landed: { by, receipts: [receipt.id] } }).then(x => x.bill), b = await freight('QUANTITY')
    assert.deepEqual((await landedOf(b)).rows.map(r => [r.sku, r.amount, r.measure]), [['G5', 250, 'KG'], ['G6', 500, 'PIECE']]); assert.deepEqual([await cost(u.productId), await cost(p.productId)], [500, 200]); assert.equal((await books()).stock, await value())
    await voidBill(ME, b.id, 'mistake'); assert.deepEqual([await cost(u.productId), await cost(p.productId)], [400, 100])
  }))
  it('a stock take counts kilos, by hand and from Excel, and says what they are worth', inA(async () => {
    const u = await make('G7', 999); await change(u, 'add', 1234); const take = await startTake(ME, { locationId: 'shop' })
    await countItem(ME, take.id, u, 1100); await assert.rejects(countItem(ME, take.id, { ...u, measure: 'PIECE' }, 2), key('measure.err.changed'))
    const sheet = await readTable(new Uint8Array(await new Response(await countSheet(take, t)).arrayBuffer())); assert.ok(JSON.stringify(sheet).includes('1.234') && JSON.stringify(sheet).includes('"kg"'))
    const file = (n: string) => readTable(new TextEncoder().encode(`SKU,Counted\nG7,${n}`)); for (const n of ['1.2345', 'x', '-1']) assert.equal((await importCounts(ME, take.id, await file(n))).problems.length, 1, n)
    assert.equal((await importCounts(ME, take.id, await file('1.1000000000000001'))).problems.length, 0)
    const before = await takeTotals(db, take.id); assert.deepEqual([before.up, before.down, before.gain, before.loss], [0, 0, 0, Math.round(134 * .999)]); assert.deepEqual(await takeWeighed(take.id), [{ measure: 'KG', up: 0, down: 134 }])
    const worth = await value('G7'); await postTake(ME, take.id); assert.equal((await takeTotals(db, take.id)).loss, worth - await value('G7'), 'what was posted is what the books took')
  }))
  it('batches, labels, low levels and lists know the kilos', inA(async () => {
    const u = await make('G8', 500); await change(u, 'add', 4000); const s = await db.inventoryItem.findFirstOrThrow({ where: { productId: u.productId } }); assert.equal(s.lowStockThreshold, 5000)
    await setLowLevel({ unit: u, locationId: 'shop', level: 250 }); const b = await recordBatch(ME, { unit: u, locationId: 'shop', lot: 'W1', expiresOn: '2020-01-01', receivedOn: '2019-12-01', quantity: 1500, note: '' }); const today = await companyToday(), list = () => batchList({ q: 'W1', locationId: '', view: 'all', today, page: 1, size: 9 })
    const one = await list(); assert.deepEqual([one.rows[0].value, one.rows[0].measure], [750, 'KG']); assert.deepEqual(one.buckets.filter(x => x.bucket === 'expired').map(x => [x.pieces, x.KG, x.value]), [[0, 1500, 750]])
    await writeOffBatch(ME, b.id, { quantity: 1500, reason: 'expired' }); assert.equal(await value('G8'), 1250); await assert.rejects(change(u, 'remove', 2501), (e: unknown) => e instanceof UserError && e.key === 'stock.err.short' && e.vars?.free === 2.5)
    assert.equal((await labelItems({ item: { productId: u.productId, variantId: null } })).items[0].measure, 'KG'); assert.equal((await findItems('G8', 'shop'))[0].measure, 'KG'); assert.equal((await stockLevels({ q: 'G8', locationId: '', page: 1, size: 9 })).rows[0].measure, 'KG')
    const all = await stockValue({ q: 'G8', at: '', noCost: false }, 1, 9); assert.deepEqual([all.totals.pieces, all.totals.KG], [0, 2500])
  }))
  it('a product with sizes in kilos: its own cost and a size’s cost, each to the cent', inA(async () => {
    const { id } = await createProduct(input('G9', { costPrice: 333, variants: ['Red', 'Green', 'Black'].map(x => ({ sku: `G9-${x}`, options: { Kind: x } })) })), v = await db.productVariant.findMany({ where: { productId: id } }), of = (n: number): Item => ({ productId: id, variantId: v[n].id, measure: 'KG' })
    for (const n of [0, 1, 2]) await change(of(n), 'add', 1501 + n); const p = await db.product.findUniqueOrThrow({ where: { id }, include: { variants: true } })
    const save = (costPrice: number) => db.product.findUniqueOrThrow({ where: { id } }).then(x => updateProduct(id, input('G9', { costPrice, variants: p.variants.map(y => ({ id: y.id, sku: y.sku, options: JSON.parse(y.optionJson) })) }), x.updatedAt.toISOString())); await save(777); assert.equal((await books()).stock, await value())
    await receive((await placed({ ...of(0), quantity: 333, unitCost: 1001 })).id, 333); await change(of(1), 'damage', 7); await save(1); await change(of(2), 'count', 0)
  }))
  it('a hundred different things in a row, and the books still say the same', inA(async () => {
    let seed = 7; const rnd = (n: number) => (seed = seed * 48271 % 2147483647) % n, u = [await make('H1', 1237), await make('H2')]
    for (const x of u) for (const at of ['shop', 'depot']) await change(x, 'add', 50_001 + rnd(999), at)
    for (let i = 0; i < 100; i++) {
      const x = u[rnd(2)], at = rnd(2) ? 'shop' : 'depot', n = 1 + rnd(900), kind = rnd(6)
      if (kind < 2) await change(x, ['add', 'remove', 'damage'][rnd(3)], n, at)
      else if (kind === 2) { const w = await send(x, n, at, at === 'shop' ? 'depot' : 'shop'); if (rnd(3)) await receiveTransfer(ME, w.id, { [w.items[0].id]: rnd(n + 1) }, w.updatedAt.toISOString()); else await cancelTransfer(ME, w.id, w.updatedAt.toISOString()) }
      else if (kind === 3) { const { bill } = await receive((await placed({ ...x, quantity: n, unitCost: 1 + rnd(5000) })).id, 1 + rnd(n)); if (bill && rnd(2)) { const l = (await returnable(bill.id))!.lines[0]; await returnGoods(ME, bill.id, { clientRef: crypto.randomUUID(), reason: 'broken', lines: [{ id: l.id, quantity: 1 + rnd(l.quantity) }] }).catch(e => { if (!(e instanceof UserError)) throw e }) } }
      else if (kind === 4) { const p = await db.product.findUniqueOrThrow({ where: { id: x.productId } }); await updateProduct(p.id, input(p.sku, { costPrice: 1 + rnd(3000) }), p.updatedAt.toISOString()) }
      else await change(x, 'count', 40_000 + rnd(20_000), at)
      if (i % 10 === 9) assert.equal((await books()).stock, await value(), `after ${i + 1}`)
    }
  }))
  it('at the same time from two places, the value still adds up', inA(async () => {
    const u = await make('H3', 333); await change(u, 'add', 9000); await change(u, 'add', 9000, 'depot')
    await Promise.all(Array.from({ length: 16 }, (_, i) => change(u, 'remove', 101 + i, i % 2 ? 'shop' : 'depot')))
  }))
})
describe('what a product is counted in', () => {
  it('changes while nothing was done with it, and takes its low levels and packs along; a copy keeps it', inA(async () => {
    const u = await make('M1', null, { measure: 'PIECE', packs: [{ name: 'Bag', size: 25 }] }), save = async (more: object) => updateProduct(u.productId, input('M1', more), (await db.product.findUniqueOrThrow({ where: { id: u.productId } })).updatedAt.toISOString())
    await setLowLevel({ unit: { ...u, measure: 'PIECE' }, locationId: 'shop', level: 3 }); const { changed } = await save({ packs: [{ name: 'Bag', size: 25_000 }] }); assert.ok(changed.includes('measure')); assert.equal((await db.inventoryItem.findFirstOrThrow({ where: { productId: u.productId } })).lowStockThreshold, 3000)
    assert.equal((await duplicateProduct(u.productId, n => `${n} 2`)).measure, 'KG'); await change(u, 'add', 5); await assert.rejects(save({ measure: 'PIECE' }), key('measure.err.used')); await change(u, 'remove', 5); await assert.rejects(save({ measure: 'L' }), key('measure.err.used'), 'also with none left')
    await assert.rejects(sql(`UPDATE "Product" SET "measure" = 'PIECE' WHERE id = '${u.productId}'`), /cannot change once it was used/); await assert.rejects(sql(`UPDATE "Product" SET "measure" = 'STONE' WHERE id = '${u.productId}'`))
  }))
  it('a page that still counts in pieces is refused, everywhere', inA(async () => {
    const u = { ...await make('M2', 100), measure: undefined }, said = key('measure.err.changed'), five = { ...u, quantity: 5 }; await assert.rejects(change({ ...u, measure: 'PIECE' }, 'add', 5), said); await assert.rejects(draft([{ ...five, unitCost: 1 }]), said); await assert.rejects(saveTransfer(null, { fromId: 'shop', toId: 'depot', lines: [five] }), said)
    await assert.rejects(draftOrders(ME, [{ ...five, coming: 0 }]), said); await assert.rejects(recordBatch(ME, { unit: { ...u, measure: 'PIECE' }, locationId: 'shop', lot: 'X', expiresOn: '', receivedOn: '2020-01-01', quantity: 1, note: '' }), said)
  }))
  it('the spreadsheet carries it, reads it, keeps it when the column is missing, and says no once used', inA(async () => {
    const u = await make('M3', 100), file = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n'))), apply = async (...lines: string[]) => { const table = await file(...lines), p = await previewImport(table, ALL); return { plan: p.plan, save: () => applyImport(table, ALL, p.stamp) } }
    assert.ok(JSON.stringify(await readTable((await exportProducts({}, t)).file)).includes('Kilograms')); const kept = await apply('SKU,Name', 'M3,Flour'); await kept.save(); assert.equal((await db.product.findUniqueOrThrow({ where: { id: u.productId } })).measure, 'KG')
    const added = await apply('SKU,Name,Price,Counted in', 'M4,Rice,2,kg', 'M5,Oil,3,لتر', 'M6,Pen,1,'); await added.save(); assert.deepEqual((await db.product.findMany({ where: { sku: { in: ['M4', 'M5', 'M6'] } }, orderBy: { sku: 'asc' } })).map(p => p.measure), ['KG', 'L', 'PIECE'])
    await change(u, 'add', 100); const no = await apply('SKU,Counted in', 'M3,Pieces', 'M4,Litres'); assert.deepEqual(no.plan.entries.map(e => [e.sku, e.action]), [['M3', 'problem'], ['M4', 'update']]); assert.equal((await apply('SKU,Counted in', 'M4,stones')).plan.entries[0].problems[0].key, 'measure.err.unknown')
  }))
  it('the database works out the same worth, and wants it said for weighed goods', inA(async () => {
    const { worth } = await import('@/lib/packs'); for (const [n, c, m] of [[1, 499, 'KG'], [1, 500, 'KG'], [-1, 500, 'KG'], [-1500, 333, 'L'], [899_999_999, 999_999, 'M'], [7, 3, 'PIECE']] as const) assert.equal(Number((await sql(`SELECT stock_worth(${n}, ${c}, '${m}')::float8 AS n`) as { n: number }[])[0].n), worth(n, c, m), `${n} ${c} ${m}`)
    const u = await make('M7', 100); await change(u, 'add', 100); const s = await db.inventoryItem.findFirstOrThrow({ where: { productId: u.productId } }); await assert.rejects(sql(`INSERT INTO "InventoryMovement" (id, "inventoryId", type, quantity, "unitCost") VALUES ('w', '${s.id}', 'ADJUSTMENT', 1, 100)`), /must say what it is worth/)
  }))
  it('company B sees and moves none of A’s kilos', async () => {
    const u = await runAsCompany(world.a, () => make('M8', 100)); await runAsCompany(world.b, async () => { await assert.rejects(change(u, 'add', 5), UserError); assert.deepEqual(await findItems('M8', 'shop'), []); assert.equal((await stockValue({ q: '', at: '', noCost: false }, 1, 9)).totals.KG, 0) })
  })
})
