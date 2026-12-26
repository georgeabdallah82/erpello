import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { guardWrites } from './guard'
import { twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { messagesFor, translator } from '@/lib/i18n'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, deleteProducts, updateProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { draftOrders, suggestion, whatToReorder } from '@/lib/reorder'
import { setLowLevel } from '@/lib/stock'
import { importPrices, offersFor, priceList, priceSheet, pricesOf, removePrice, savePrice } from '@/lib/supplier-prices'
import { createSupplier, deleteSupplier, readSupplier, supplierList, supplierTypes, updateSupplier } from '@/lib/suppliers'
import { readTable } from '@/lib/table-file'
import { theirPrice, theirPriceForOne } from '@/lib/their-prices'
import { UserError } from '@/lib/user-error'

const db = guardWrites(prisma.db), ME = 'someone', BOX = { name: 'Box', size: 12 }
const world = twoCompanies(async () => {
  await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } })
  for (const [id, name] of [['sup', 'Bekaa Foods'], ['two', 'Zahle Trade']]) await db.supplier.create({ data: { id, name } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const input = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', packs: [BOX], ...more })
const make = async (sku: string, more: object = {}) => ({ productId: (await createProduct(input(sku, more))).id, variantId: null as string | null })
const set = (unit: object, price: unknown, more: object = {}, supplier = 'sup') => savePrice(supplier, { ...unit, price, ...more })
const all = (q = '', supplier = 'sup') => priceList(supplier, { q, page: 1, size: 100 }), seen = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).updatedAt.toISOString()
const file = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n')))
const size = (value: string, sku: string) => ({ sku, options: { Size: value } })

describe('supplier types', () => {
  it('are the company\'s own words, written one way, and the list can show one of them', inA(async () => {
    const a = await createSupplier(readSupplier({ name: 'T1', type: '  Fresh   farm ' })), b = await createSupplier(readSupplier({ name: 'T2', type: 'FRESH FARM' })); await createSupplier(readSupplier({ name: 'T3', type: 'Importer' }))
    assert.deepEqual([a.type, b.type, await supplierTypes()], ['Fresh farm', 'Fresh farm', ['Fresh farm', 'Importer']]); assert.deepEqual((await supplierList({ q: '', type: 'Fresh farm', page: 1, size: 9 })).rows.map(r => r.name), ['T1', 'T2'])
    await updateSupplier(a.id, readSupplier({ name: 'T1' })); assert.equal((await db.supplier.findUniqueOrThrow({ where: { id: a.id } })).type, null)
  }))
})
describe('supplier prices', () => {
  it('one for each way to buy an item: added, changed, removed; only real prices of real things', inA(async () => {
    const u = await make('P1')
    assert.deepEqual((await set(u, 90, { code: ' BF-1 ' })).added, 1); assert.equal((await set(u, 1000, { pack: 'Box' })).added, 1)
    const again = await set(u, 95, { code: 'BF-1' }); assert.deepEqual([again.added, again.changed, again.changes], [0, 1, [{ item: 'P1', from: 90, to: 95 }]]); assert.equal((await set(u, 95, { code: 'BF-1' })).same, 1)
    const { rows } = await all('bf-1'); assert.deepEqual(rows.map(r => [r.sku, r.supplierCode, r.packName, r.price]), [['P1', 'BF-1', null, 95]])
    for (const bad of [0, -1, 1.5, null, '5', 100_000_001]) await assert.rejects(set(u, bad), key('asks.err.price'), String(bad))
    await assert.rejects(set(u, 5, { pack: 'Barrel' }), key('packs.err.gone')); await assert.rejects(set({ productId: 'x' }, 5), key('products.err.gone')); await assert.rejects(set({ ...u, variantId: 'x' }, 5), key('products.err.gone')); await assert.rejects(set(u, 5, {}, 'nobody'), key('suppliers.err.gone'))
    await assert.rejects(removePrice('two', rows[0].id), key('asks.err.gone'), 'only from its own supplier\'s list'); await removePrice('sup', rows[0].id); await assert.rejects(removePrice('sup', rows[0].id), key('asks.err.gone')); assert.equal((await all('P1')).total, 1)
    const race = await Promise.allSettled([1, 2, 3, 4].map(n => set(u, n * 100))); assert.ok(race.every(r => r.status === 'fulfilled')); assert.equal(await db.supplierPrice.count({ where: { ...u, supplierId: 'sup', packName: null } }), 1)
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: u.productId } })).costPrice, 400, 'a list changes no cost')
  }))
  it('an order starts with what its supplier asks, before what was last paid', inA(async () => {
    const u = await make('O1'), pay = async (unitCost: number, pack?: object) => { const o = await saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 0, lines: [{ ...u, quantity: 1, unitCost, pack }] }), p = await placeOrder(o.id, o.updatedAt.toISOString()), i = await db.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: o.id } }); await receiveOrder(ME, o.id, { seen: p.updatedAt.toISOString(), lines: [{ id: i.id, quantity: i.quantityOrdered }] }) }
    await pay(1100, BOX); const box = async (supplier?: string) => { const s = await suggestion(u, supplier); return [s.pack?.name ?? null, s.pack?.cost ?? s.unitCost] }
    assert.deepEqual(await box('sup'), ['Box', 1100], 'nothing listed: what was paid'); await set(u, 100); assert.deepEqual(await box('sup'), [null, 100], 'they only list the piece'); await set(u, 1150, { pack: 'Box' }); assert.deepEqual(await box('sup'), ['Box', 1150]); assert.deepEqual(await box('two'), ['Box', 1100]); assert.deepEqual(await box(), ['Box', 1100])
    await set(u, 900, { pack: 'Box' }, 'two'); assert.deepEqual(await box('two'), ['Box', 900]); assert.equal((await all('O1')).rows[0].lastPaid, 92, 'the piece in the box of $11.00'); assert.equal((await all('O1', 'two')).rows[0].lastPaid, null, 'nothing was bought from them')
    assert.deepEqual((await offersFor(u.productId)).map(o => [o.supplier, o.packName, o.price]), [['Bekaa Foods', null, 100], ['Bekaa Foods', 'Box', 1150], ['Zahle Trade', 'Box', 900]])
  }))
  it('what to reorder and its draft orders use the price of the product\'s own supplier', inA(async () => {
    const u = await make('R1', { vendor: 'Bekaa Foods' }), b = await make('R2', { vendor: 'Bekaa Foods' }), c = await make('R3', { vendor: 'Bekaa Foods' }); for (const x of [u, b, c]) await setLowLevel({ unit: x, locationId: 'shop', level: 3 })
    await set(u, 77); await set(u, 11, {}, 'two'); await set(b, 1000, { pack: 'Box' })
    const rows = (await whatToReorder(30)).filter(r => /^R[123]$/.test(r.sku)); assert.deepEqual(rows.map(r => [r.sku, r.cost]).sort(), [['R1', 77], ['R2', 83], ['R3', 400]])
    const [made] = await draftOrders(ME, rows.map(r => ({ productId: r.productId, variantId: r.variantId, quantity: 4, coming: r.coming }))); assert.deepEqual(new Map((await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: made.id } })).map(i => [i.productId, i.unitCost])), new Map([[u.productId, 77], [b.productId, 83], [c.productId, 400]]))
  }))
  it('a price for every size, and one size with its own', inA(async () => {
    const u = await make('S1', { variants: [size('S', 'S1-S'), size('M', 'S1-M')] }), [m, s] = await db.productVariant.findMany({ where: { productId: u.productId }, orderBy: { sku: 'asc' } })
    await set(u, 500); await set({ ...u, variantId: m.id }, 600); const list = await pricesOf('sup', [u.productId]); assert.deepEqual([theirPrice(list, { ...u, variantId: s.id }, null), theirPrice(list, { ...u, variantId: m.id }, null), theirPrice(list, { ...u, variantId: m.id }, BOX)], [500, 600, null])
    assert.deepEqual((await all('S1')).rows.map(r => [r.size, r.sizes]), [[null, true], ['M', false]])
  }))
  it('a pack that changed: its price is shown but no longer used; a new unit takes the packs along; what goes takes its prices', inA(async () => {
    const u = await make('C1'), save = async (more: object) => updateProduct(u.productId, input('C1', more), await seen(u.productId)); await set(u, 1000, { pack: 'Box' })
    await save({ name: 'Renamed' }); assert.equal((await pricesOf('sup', [u.productId])).length, 1, 'saving the product leaves it'); await save({ packs: [{ name: 'Box', size: 24 }] })
    assert.equal((await pricesOf('sup', [u.productId])).length, 0); assert.deepEqual((await all('C1')).rows.map(r => [r.packSize, r.current]), [[12, false]]); assert.equal((await suggestion(u, 'sup')).pack, null)
    await set(u, 1900, { pack: 'Box' }); assert.deepEqual((await all('C1')).rows.map(r => [r.packSize, r.price, r.current]), [[24, 1900, true]])
    await save({ measure: 'KG', packs: [{ name: 'Box', size: 24_000 }] }); const kilos = await pricesOf('sup', [u.productId]); assert.equal(kilos[0]?.packSize, 24_000); assert.equal(theirPriceForOne(kilos, u, 'KG'), 79)
    await deleteProducts([u.productId]); assert.equal(await db.supplierPrice.count({ where: u }), 0); const gone = await createSupplier(readSupplier({ name: 'Gone' })); await set(await make('C2'), 5, {}, gone.id); await deleteSupplier(gone.id); assert.equal(await db.supplierPrice.count({ where: { supplierId: gone.id } }), 0)
  }))
  it('the spreadsheet: what they sell comes out to fill in, and comes back in either language with nothing changed', inA(async () => {
    const s = await createSupplier(readSupplier({ name: 'Sheet Co' })), a = await make('X1', { vendor: 'Sheet Co', barcode: 'x-main', codes: [{ code: 'x-box', pack: 'Box' }] }); await make('X2', { vendor: 'Sheet Co' }); await set(a, 125, { code: 'SC-9' }, s.id); await set(a, 1400, { pack: 'Box', code: 'SC-9B' }, s.id)
    for (const locale of ['en', 'ar'] as const) { const t = await readTable(await priceSheet(s, translator(messagesFor(locale)))); assert.deepEqual(t.rows.map(r => [r.cells[0], r.cells[2] ?? '', r.cells[5] ?? '', r.cells[6] ?? '']), [['X1', 'SC-9', '', '1.25'], ['X1', 'SC-9B', 'Box', '14'], ['X2', '', '', '']]); const { done, problems } = await importPrices(s.id, t); assert.deepEqual([problems, done?.added, done?.changed, done?.same], [[], 0, 0, 2]) }
    // Their own list: found by their code; the code of a box means the box; an empty price is left out; codes stay.
    const { done } = await importPrices(s.id, await file('Their code,Barcode,Their price', 'SC-9,,1.30', 'SC-9B,,15', ',x-main,')); assert.deepEqual([done?.changed, done?.changes.map(c => [c.from, c.to])], [2, [[125, 130], [1400, 1500]]])
    assert.equal((await importPrices(s.id, await file('Barcode,Their price', 'x-box,16'))).done?.changed, 1); assert.deepEqual((await all('', s.id)).rows.map(r => [r.packName, r.price, r.supplierCode]), [[null, 130, 'SC-9'], ['Box', 1600, 'SC-9B']])
    assert.equal((await importPrices(s.id, await file('SKU,Bought by,Their price', 'x1,Piece,1.31', 'X1,box,$17.00'))).done?.changed, 2)
  }))
  it('one wrong row stops the file, and each is named', inA(async () => {
    await make('W1'); const w = await make('W2'); await set(w, 5, { code: 'same' }); await set(w, 50, { code: 'same', pack: 'Box' }); const before = await db.supplierPrice.count()
    const { done, problems } = await importPrices('sup', await file('SKU,Their code,Bought by,Their price', 'W1,,,2', 'NOPE,,,2', ',,,2', 'W1,,Barrel,2', 'W1,,,ten', 'W1,,,0', 'w1,,,3', ',same,,1'))
    assert.equal(done, null); assert.deepEqual(problems.map(p => [p.line, p.key.slice(9)]), [[3, 'item'], [4, 'noItem'], [5, 'pack'], [6, 'amount'], [7, 'amount'], [8, 'twice'], [9, 'whichPack']]); assert.equal(await db.supplierPrice.count(), before)
    await assert.rejects(importPrices('sup', await file('SKU,Price', 'W1,2')), key('asks.err.columns')); await assert.rejects(importPrices('sup', await file('SKU,Their price', 'W1,')), key('asks.err.noPrices'))
    await set({ productId: (await make('W3')).productId, variantId: null }, 5, { code: 'same' }); assert.deepEqual((await importPrices('sup', await file('Their code,Their price', 'same,1'))).problems.map(p => p.key), ['asks.err.codeTwo'])
  }))
})
describe('company B and the prices of company A', () => {
  it('can neither read, change, remove nor download them', async () => {
    const { u, id } = await runAsCompany(world.a, async () => { const u = await make('ISO'); await set(u, 321, { code: 'iso' }); return { u, id: (await db.supplierPrice.findFirstOrThrow({ where: u })).id } })
    await runAsCompany(world.b, async () => {
      // The same supplier id in both, so a mix-up would show.
      assert.equal((await all()).total, 0); assert.deepEqual([await pricesOf('sup', [u.productId]), await offersFor(u.productId)], [[], []]); await assert.rejects(set(u, 1), key('products.err.gone')); await assert.rejects(removePrice('sup', id), key('asks.err.gone'))
      assert.deepEqual((await importPrices('sup', await file('Their code,Their price', 'iso,1'))).problems.map(p => p.key), ['asks.err.item']); assert.equal((await readTable(await priceSheet({ id: 'sup', name: 'Bekaa Foods' }, translator(messagesFor('en')))).catch(e => { assert.ok(key('import.err.empty')(e)); return { rows: [] } })).rows.length, 0)
    })
    await runAsCompany(world.a, async () => assert.equal((await db.supplierPrice.findUniqueOrThrow({ where: { id } })).price, 321))
  })
})
