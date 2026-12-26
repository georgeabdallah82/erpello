import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { guardWrites } from './guard'
import { twoCompanies } from './setup'
import { giveBarcodes } from '@/lib/barcodes'
import { inStoreCode } from '@/lib/barcode-codes'
import { runAsCompany } from '@/lib/company/current'
import { messagesFor, translator } from '@/lib/i18n'
import * as prisma from '@/lib/prisma'
import { productFilter } from '@/lib/product-filter'
import { applyImport, exportProducts, previewImport } from '@/lib/product-import'
import { readProduct } from '@/lib/product-input'
import type { Options } from '@/lib/product-sheet'
import { createProduct, deleteProducts, duplicateProduct, updateProduct } from '@/lib/products'
import { batchList, recordBatch } from '@/lib/batches'
import { adjustStock } from '@/lib/stock'
import { findItems, stockLevels } from '@/lib/stock-list'
import { importCounts, startTake } from '@/lib/stock-takes'
import { stockValue } from '@/lib/stock-value'
import { readTable } from '@/lib/table-file'
import { UserError } from '@/lib/user-error'

const db = guardWrites(prisma.db), BOX = { name: 'Box', size: 12 }
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const input = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', packs: [BOX, { name: 'Carton', size: 48 }], ...more })
const size = (value: string, sku: string, more = {}) => ({ sku, options: { Size: value }, ...more })
const load = (id: string) => db.product.findUniqueOrThrow({ where: { id }, include: { variants: { orderBy: { sku: 'asc' } }, codes: { orderBy: { code: 'asc' } }, packs: true } })
const codes = async (id: string) => { const p = await load(id); return p.codes.map(c => [c.code, p.variants.find(v => v.id === c.variantId)?.sku ?? null, c.packName]) }
const table = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n'))), all: Options = { mode: 'all', asDraft: false, newCategories: false }
const run = async (t: Awaited<ReturnType<typeof table>>) => { const { plan, stamp } = await previewImport(t, all); assert.deepEqual(plan.entries.flatMap(e => e.problems), []); return applyImport(t, all, stamp) }

describe('several barcodes for one item', () => {
  it('an item has as many as it needs, and any of them finds it, with the pack it is on', inA(async () => {
    const { id } = await createProduct(input('A1', { barcode: 'a-main', codes: [{ code: 'a-old' }, { code: 'a-box', pack: 'box' }] }))
    assert.deepEqual(await codes(id), [['a-box', null, 'Box'], ['a-old', null, null]])
    const found = async (q: string) => (await findItems(q, 'shop')).map(f => [f.sku, f.exact, f.pack])
    assert.deepEqual([await found('a-main'), await found('A1'), await found('a-old'), await found('a-box')], [[['A1', true, null]], [['A1', true, null]], [['A1', true, null]], [['A1', true, BOX]]])
    assert.deepEqual(await found('a-bo'), [], 'part of a barcode finds nothing')
    const { id: sized } = await createProduct(input('A2', { variants: [size('S', 'A2-S', { codes: [{ code: 's-box', pack: 'Box' }] }), size('M', 'A2-M', { codes: [{ code: 'm-old' }] })] }))
    assert.deepEqual(await codes(sized), [['m-old', 'A2-M', null], ['s-box', 'A2-S', 'Box']]); assert.deepEqual([await found('s-box'), await found('m-old')], [[['A2-S', true, BOX]], [['A2-M', true, null]]])
  }))
  it('the lists of products, stock, value and batches find it too', inA(async () => {
    const { id } = await createProduct(input('L1', { codes: [{ code: 'l-old' }] })), unit = { productId: id, variantId: null }
    await adjustStock('me', { unit, locationId: 'shop', kind: 'count', quantity: 5, seen: 0, reason: 'for the test' })
    await recordBatch('me', { unit, locationId: 'shop', quantity: 5, lot: 'LOT', expiresOn: null, receivedOn: '2026-01-01', note: '' })
    assert.equal(await db.product.count({ where: productFilter({ q: 'l-old' }).exact }), 1); assert.deepEqual((await stockLevels({ q: 'l-old', locationId: '', page: 1, size: 9 })).rows.map(r => r.sku), ['L1'])
    assert.equal((await stockValue({ q: 'l-old', at: '', noCost: false }, 1, 9)).totals.items, 1); assert.equal((await batchList({ q: 'l-old', locationId: '', view: 'all', today: '2026-01-02', page: 1, size: 9 })).rows.length, 1)
  }))
  it('changing them is told, a renamed pack keeps its barcode, and what goes takes its barcodes along', inA(async () => {
    const { id } = await createProduct(input('C1', { codes: [{ code: 'c-box', pack: 'Box' }, { code: 'c-old' }] }))
    const save = async (more: object) => updateProduct(id, input('C1', more), (await load(id)).updatedAt.toISOString())
    assert.deepEqual((await save({ codes: [{ code: 'c-old' }, { code: 'c-box', pack: 'Box' }] })).changed, [], 'another order is no change')
    assert.deepEqual((await save({ packs: [{ name: 'Case', size: 12 }], codes: [{ code: 'c-box', pack: 'Case' }] })).changed, ['packs', 'barcodes']); assert.deepEqual(await codes(id), [['c-box', null, 'Case']])
    assert.deepEqual((await save({ packs: [], codes: [{ code: 'c-box' }] })).changed, ['packs', 'barcodes']); assert.deepEqual(await codes(id), [['c-box', null, null]])
    // The product gets sizes: each barcode must then say whose it is.
    assert.throws(() => input('C1', { codes: [{ code: 'c-box' }], variants: [size('S', 'C1-S')] }), key('codes.err.size'))
    await save({ variants: [size('S', 'C1-S', { codes: [{ code: 'c-box', pack: 'Box' }] }), size('M', 'C1-M', { codes: [{ code: 'c-m' }] })] }); const [m, s] = (await load(id)).variants
    // Two sizes swap theirs, and a size's barcode becomes its main one.
    await save({ variants: [{ id: s.id, ...size('S', 'C1-S', { codes: [{ code: 'c-m' }] }) }, { id: m.id, ...size('M', 'C1-M', { barcode: 'c-box' }) }] }); assert.deepEqual(await codes(id), [['c-m', 'C1-S', null]])
    await save({ variants: [{ id: m.id, ...size('M', 'C1-M', { barcode: 'c-box' }) }] }); assert.deepEqual(await codes(id), [])
    await createProduct(input('C2', { codes: [{ code: 'c-m' }] }))
    assert.deepEqual(await codes((await duplicateProduct((await db.product.findUniqueOrThrow({ where: { sku: 'C2' } })).id, n => `${n} 2`)).id), [], 'a copy has none')
    await deleteProducts([(await db.product.findUniqueOrThrow({ where: { sku: 'C2' } })).id]); assert.equal(await db.productBarcode.count({ where: { code: 'c-m' } }), 0)
  }))
  it('a code belongs to one item, whichever kind it is', inA(async () => {
    await createProduct(input('T1', { barcode: 't-main', codes: [{ code: 't-more' }, { code: 't-box', pack: 'Box' }] }))
    for (const code of ['t-more', 't-box']) for (const more of [{ sku: code }, { barcode: code }, { codes: [{ code }] }, { variants: [size('S', code)] }, { variants: [size('S', 'T2-S', { codes: [{ code, pack: 'Box' }] })] }]) await assert.rejects(createProduct(input('T2', more)), key('products.err.codeTaken'))
    for (const code of ['T1', 't-main']) await assert.rejects(createProduct(input('T2', { codes: [{ code }] })), key('products.err.codeTaken'))
    for (const more of [{ codes: [{ code: 'T3' }] }, { barcode: 'b', codes: [{ code: 'b', pack: 'Box' }] }, { codes: [{ code: 'b' }, { code: 'b', pack: 'Box' }] }]) assert.throws(() => input('T3', more), key('products.err.codeTwice'))
    assert.throws(() => input('T3', { codes: [{ code: ' ' }] }), key('codes.err.empty')); assert.throws(() => input('T3', { codes: [{ code: 'z', pack: 'Barrel' }] }), key('codes.err.pack')); assert.throws(() => input('T3', { codes: Array.from({ length: 101 }, (_, i) => ({ code: `z${i}` })) }), key('codes.err.tooMany'))
    const race = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => createProduct(input(`TR-${i}`, i % 2 ? { barcode: 't-race' } : { codes: [{ code: 't-race' }] })))); assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  }))
  it('the numbers Erpello gives never repeat one that is on a box', inA(async () => {
    const { id } = await createProduct(input('G1', { codes: [{ code: inStoreCode(700), pack: 'Box' }] })); assert.deepEqual((await giveBarcodes([{ productId: id, variantId: null }])).map(g => g.code), [inStoreCode(701)])
  }))
  it('a count from a file: another barcode counts, a box\'s is refused because three could be boxes or pieces', inA(async () => {
    await createProduct(input('F1', { codes: [{ code: 'f-old' }, { code: 'F-BOX', pack: 'Box' }] })); const take = await startTake('me', { locationId: 'shop' }), read = async (code: string) => importCounts('me', take.id, await table('Barcode,Counted', `${code},3`))
    assert.deepEqual(await read('f-old'), { saved: 1, problems: [] }); assert.deepEqual((await read('f-box')).problems.map(p => [p.key, p.vars?.name]), [['takes.err.pack', 'Box']])
  }))
  it('the spreadsheet has them: out and in again is no change, two products can swap, a wrong pack stops the file', inA(async () => {
    const a = await createProduct(input('X1', { codes: [{ code: 'x-1' }, { code: 'x-box', pack: 'Box' }] })), b = await createProduct(input('X2', { variants: [size('S', 'X2-S', { codes: [{ code: 'x-2' }] })] }))
    for (const locale of ['en', 'ar'] as const) { const { plan, sheet } = await previewImport(await readTable((await exportProducts(productFilter({}).exact, translator(messagesFor(locale)))).file), all); assert.deepEqual([sheet.ignored, new Set(plan.entries.map(e => e.action))], [[], new Set(['same'])]) }
    const { plan } = await previewImport(await table('SKU,More barcodes', 'X1,x-2 | box: x-box | x-3'), all); assert.deepEqual([plan.entries[0].action, plan.entries[0].problems[0].key], ['problem', 'products.err.codeTaken'])
    assert.equal((await run(await table('SKU,More barcodes', 'X1,x-2 | box: x-box', 'X2-S,x-1'))).changed, 2); assert.deepEqual([await codes(a.id), await codes(b.id)], [[['x-2', null, null], ['x-box', null, 'Box']], [['x-1', 'X2-S', null]]])
    await run(await table('SKU,Price', 'X1,11')); assert.equal((await codes(a.id)).length, 2, 'a file without the column leaves them'); assert.deepEqual((await load(a.id)).packs.map(p => p.size).sort((x, y) => x - y), [12, 48], 'and never changes a pack')
    assert.deepEqual((await previewImport(await table('SKU,More barcodes', 'X1,Barrel: x-9'), all)).plan.entries[0].problems.map(p => p.key), ['codes.err.pack'])
    assert.deepEqual((await previewImport(await table('SKU,More barcodes', 'X1,5.28123E+12'), all)).plan.entries[0].problems.map(p => p.key), ['import.err.longNumber'])
    await run(await table('SKU,Name,Price,More barcodes', 'X9,New one,5,x-9 | x-10')); assert.equal(await db.productBarcode.count({ where: { product: { sku: 'X9' } } }), 2)
  }))
  it('the database itself refuses a barcode twice, an empty one, and one on a pack that isn\'t there', inA(async () => {
    const { id } = await createProduct(input('D1', { codes: [{ code: 'd-1' }] }))
    for (const data of [{ code: 'd-1' }, { code: '' }, { code: ' d' }, { code: 'd-2', packName: 'Barrel' }]) await assert.rejects(db.productBarcode.create({ data: { productId: id, ...data } }))
  }))
})
describe('company B and the barcodes of company A', () => {
  it('finds nothing by them, and can use the same ones itself', async () => {
    const id = await runAsCompany(world.a, async () => (await createProduct(input('ISO', { codes: [{ code: 'iso-box', pack: 'Box' }] }))).id)
    await runAsCompany(world.b, async () => {
      assert.deepEqual(await findItems('iso-box', 'shop', true), []); assert.equal(await db.productBarcode.count(), 0); assert.equal(await db.product.count({ where: productFilter({ q: 'iso-box' }).exact }), 0)
      assert.deepEqual(await giveBarcodes([{ productId: id, variantId: null }]), [])
      await createProduct(input('ISO', { name: 'Of B', codes: [{ code: 'iso-box' }] })); assert.deepEqual((await findItems('iso-box', 'shop')).map(f => [f.name, f.pack]), [['Of B', null]])
    })
    await runAsCompany(world.a, async () => assert.deepEqual((await findItems('iso-box', 'shop')).map(f => [f.name, f.pack?.name]), [['Item ISO', 'Box']]))
  })
})
