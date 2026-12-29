import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { PRODUCT_HISTORY, PRODUCT_OWN, VARIANT_HISTORY } from '@/lib/product-usage'
import { createProduct, deleteProducts, duplicateProduct, updateProduct } from '@/lib/products'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db)
// The same ids in both companies, so a mix-up would show.
const world = twoCompanies(async company => {
  await db.collection.create({ data: { id: 'cat', name: `Pantry of ${company.name}`, slug: 'pantry' } })
  await db.metafieldDefinition.create({ data: { id: 'origin', namespace: 'custom', key: 'origin', name: 'Origin', type: 'single_line_text_field' } })
  await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop' } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const product = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, status: 'ACTIVE', ...more })
const size = (value: string, sku: string, more = {}) => ({ sku, options: { Size: value }, ...more })
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const load = (id: string) => db.product.findUniqueOrThrow({ where: { id }, include: { variants: { orderBy: { sku: 'asc' } }, images: true, tags: true, collections: true, metafields: true } })
const photo = (n: number) => `products/00000000-0000-4000-8000-00000000000${n}.png`

describe('products', () => {
  it('saves a product with everything on its page, and changes it', inA(async () => {
    const { id } = await createProduct(product('OIL', { barcode: '111', costPrice: 600, categoryIds: ['cat'], tags: ['green'], photos: [photo(1), photo(2)], fields: [{ definitionId: 'origin', value: 'Koura' }], variants: [size('S', 'OIL-1'), size('M', 'OIL-2', { price: 1500 })] }))
    const before = await load(id)
    assert.deepEqual([before.variants.map(v => v.price), before.tags.length, before.collections.length, before.metafields[0].value, before.images.length], [[null, 1500], 1, 1, 'Koura', 2])
    assert.equal(await db.inventoryItem.count({ where: { productId: id } }), 0, 'saving a product never touches stock')
    const { changed } = await updateProduct(id, product('OIL', { barcode: '111', costPrice: 700, photos: [photo(2)], variants: [{ id: before.variants[1].id, ...size('M', 'OIL-2') }, size('L', 'OIL-3')] }), before.updatedAt.toISOString())
    const after = await load(id)
    assert.deepEqual(changed, ['costPrice'])
    assert.deepEqual([after.variants.map(v => v.sku), after.variants[0].id === before.variants[1].id, after.tags.length, after.collections.length, after.metafields.length, after.images.map(i => i.url)], [['OIL-2', 'OIL-3'], true, 0, 0, 0, [photo(2)]])
    assert.ok(await db.productCostChange.count({ where: { productId: id } }) >= 1, 'the database keeps the cost history')
    await assert.rejects(updateProduct(id, product('OIL'), before.updatedAt.toISOString()), key('products.err.changed'), 'the older page may not save over the newer')
  }))
  it('two sizes can swap codes', inA(async () => {
    const { id } = await createProduct(product('SWAP', { variants: [size('S', 'SW-1', { barcode: 'b1' }), size('M', 'SW-2', { barcode: 'b2' })] })), p = await load(id)
    await updateProduct(id, product('SWAP', { variants: [{ id: p.variants[0].id, ...size('S', 'SW-2', { barcode: 'b2' }) }, { id: p.variants[1].id, ...size('M', 'SW-1', { barcode: 'b1' }) }] }), p.updatedAt.toISOString())
    assert.deepEqual((await load(id)).variants.map(v => [v.name, v.sku, v.barcode]), [['M', 'SW-1', 'b1'], ['S', 'SW-2', 'b2']])
  }))
  it('a code belongs to one item, whichever kind of code it is', inA(async () => {
    await createProduct(product('ONE', { barcode: '500', variants: [size('S', 'ONE-1', { barcode: '501' })] }))
    for (const taken of ['ONE', '500', 'ONE-1', '501']) {
      await assert.rejects(createProduct(product(taken)), key('products.err.codeTaken'), taken)
      await assert.rejects(createProduct(product('NEW', { barcode: taken })), key('products.err.codeTaken'), taken)
      await assert.rejects(createProduct(product('NEW', { variants: [size('S', 'NEW-1', { barcode: taken })] })), key('products.err.codeTaken'), taken)
    }
    assert.equal(await db.product.count({ where: { sku: 'NEW' } }), 0, 'nothing half saved')
  }))
  it('people saving the same code at the same moment: exactly one gets it', inA(async () => {
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => createProduct(product(`RACE-${i}`, i % 2 ? { barcode: '777' } : { variants: [size('S', '777')] }))))
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.ok(results.every(r => r.status === 'fulfilled' || key('products.err.codeTaken')(r.reason)))
  }))
  it('a copy is a draft with its own codes', inA(async () => {
    const { id } = await createProduct(product('SRC', { barcode: '900', photos: [photo(3)], categoryIds: ['cat'], variants: [size('S', 'SRC-1', { barcode: '901' })] }))
    const copy = await load((await duplicateProduct(id, name => `${name} (copy)`)).id)
    assert.deepEqual([copy.name, copy.status, copy.barcode, copy.variants[0].barcode, copy.images[0].url, copy.collections.length], ['Item SRC (copy)', 'DRAFT', null, null, photo(3), 1])
    assert.match(copy.sku, /^SRC-COPY-/); assert.match(copy.variants[0].sku, /^SRC-1-COPY-/)
  }))
  it('what was ever used stays; what was never used can go', inA(async () => {
    const make = async (sku: string) => load((await createProduct(product(sku, { variants: [size('S', `${sku}-1`), size('M', `${sku}-2`)] }))).id)
    const [free, stocked, moved, empty] = [await make('FREE'), await make('STOCKED'), await make('MOVED'), await make('EMPTY')]
    const shelf = (p: typeof free, quantity: number) => db.inventoryItem.create({ data: { productId: p.id, variantId: p.variants[0].id, locationId: 'shop', quantity } })
    await shelf(stocked, 3); await shelf(empty, 0)
    await db.inventoryMovement.create({ data: { inventoryId: (await shelf(moved, 0)).id, type: 'ADJUSTMENT', quantity: 0 } })
    for (const p of [stocked, moved]) {
      await assert.rejects(updateProduct(p.id, product(p.sku, { variants: [{ id: p.variants[1].id, ...size('M', p.variants[1].sku) }] }), p.updatedAt.toISOString()), key('products.err.variantUsed'))
      assert.equal((await load(p.id)).variants.length, 2)
    }
    await updateProduct(stocked.id, product('STOCKED', { variants: [{ id: stocked.variants[0].id, ...size('S', 'STOCKED-1') }] }), stocked.updatedAt.toISOString())
    const result = await deleteProducts([free, stocked, moved, empty].map(p => p.id))
    assert.deepEqual([result.deleted.map(p => p.sku).sort(), result.kept.map(p => p.sku).sort()], [['EMPTY', 'FREE'], ['MOVED', 'STOCKED']])
  }))
  it('every table that names a product or size is either history or part of the product', inA(async () => {
    const tables = async (column: string) => (await db.$queryRaw<{ t: string }[]>`SELECT c.table_name::text AS t FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.column_name = ${column}`).map(r => r.t).sort()
    assert.deepEqual(await tables('productId'), [...PRODUCT_HISTORY, ...PRODUCT_OWN].sort())
    const own: string[] = ['InventoryItem', 'PriceListItem', 'ProductBarcode', 'ProductCostChange', 'ProductPriceChange', 'SupplierPrice'], all = await tables('variantId')
    assert.deepEqual(all.filter(t => !own.includes(t)), [...VARIANT_HISTORY].sort())
  }))
})

describe('company B and the products of company A', () => {
  it('can reuse every code, and cannot read, change, copy or delete A\'s', async () => {
    const id = await runAsCompany(world.a, async () => (await createProduct(product('SHARED', { barcode: '4242', categoryIds: ['cat'] }))).id)
    const seen = await runAsCompany(world.a, async () => (await load(id)).updatedAt.toISOString())
    await runAsCompany(world.b, async () => {
      assert.equal(await db.product.count(), 0)
      await assert.rejects(updateProduct(id, product('HACK'), seen), key('products.err.gone'))
      await assert.rejects(duplicateProduct(id, n => n), key('products.err.gone'))
      assert.deepEqual(await deleteProducts([id]), { deleted: [], kept: [] })
      await createProduct(product('SHARED', { barcode: '4242', categoryIds: ['cat'] }))
      assert.equal(await db.collectionProduct.count(), 1)
      await db.product.deleteMany({ where: { sku: { not: '' } } })
    })
    await runAsCompany(world.a, async () => { assert.equal((await load(id)).sku, 'SHARED'); assert.equal((await load(id)).collections.length, 1) })
  })
})
