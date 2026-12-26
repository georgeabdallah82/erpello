import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { guardWrites } from './guard'
import { twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { messagesFor, translator } from '@/lib/i18n'
import * as prisma from '@/lib/prisma'
import { productFilter } from '@/lib/product-filter'
import { applyImport, exportProducts, previewImport } from '@/lib/product-import'
import { readProduct } from '@/lib/product-input'
import type { Options } from '@/lib/product-sheet'
import { createProduct } from '@/lib/products'
import { readTable } from '@/lib/table-file'
import { UserError } from '@/lib/user-error'

const db = guardWrites(prisma.db)
const world = twoCompanies(async company => {
  await db.collection.create({ data: { id: 'cat', name: 'Pantry', slug: 'pantry' } })
  await db.metafieldDefinition.create({ data: { id: 'origin', namespace: 'custom', key: 'origin', name: 'Origin', type: 'single_line_text_field' } })
  await createProduct(readProduct({ name: `Oil of ${company.name}`, sku: 'OIL', barcode: '0042', basePrice: 1250, compareAtPrice: 1500, costPrice: 800, status: 'ACTIVE', description: '=1+1', tags: ['a', 'b'], categoryIds: ['cat'], weight: 1.5, weightUnit: 'kg', fields: [{ definitionId: 'origin', value: 'Koura' }], variants: [{ sku: 'OIL-S', options: { Size: 'S' }, barcode: 'b1' }, { sku: 'OIL-L', options: { Size: 'L' }, price: 2000, barcode: 'b2' }] }))
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const all: Options = { mode: 'all', asDraft: false, newCategories: false }
const table = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n')))
const run = async (t: Awaited<ReturnType<typeof table>>, options = all) => { const { plan, stamp } = await previewImport(t, options); assert.deepEqual(plan.entries.flatMap(e => e.problems), []); return applyImport(t, options, stamp) }
const load = (sku: string) => db.product.findUniqueOrThrow({ where: { sku }, include: { variants: { orderBy: { sku: 'asc' } }, tags: true, collections: true, metafields: true } })
const everything = productFilter({}).exact

describe('importing and exporting products', () => {
  it('an export, in either language, reads back as no change at all', inA(async () => {
    for (const locale of ['en', 'ar'] as const) {
      const { file, count } = await exportProducts(everything, translator(messagesFor(locale))), { plan, sheet } = await previewImport(await readTable(file), all)
      assert.deepEqual([count, sheet.ignored, plan.entries.map(e => [e.action, e.problems])], [1, [], [['same', []], ['same', []], ['same', []]]])
    }
  }))
  it('changes only what the file says, keeps ids, and swaps barcodes', inA(async () => {
    const before = await load('OIL')
    assert.deepEqual(await run(await table('SKU,Price,Cost,Barcode', 'OIL,13,9,', 'OIL-S,,,b2', 'OIL-L,21,,b1')), { added: 0, changed: 1, categories: 0 })
    const after = await load('OIL')
    assert.deepEqual([after.basePrice, after.costPrice, after.barcode, after.description, after.tags.length, after.collections.length, after.metafields[0].value], [1300, 900, '0042', '=1+1', 2, 1, 'Koura'])
    assert.deepEqual(after.variants.map(v => [v.id, v.barcode, v.price]), [[before.variants[0].id, 'b1', 2100], [before.variants[1].id, 'b2', null]])
    assert.ok(after.updatedAt > before.updatedAt, 'a page open since before can\'t save over it')
    assert.ok(await db.productCostChange.count({ where: { productId: after.id, newCost: 900 } }) === 1, 'the cost history is kept')
    assert.equal(await db.inventoryItem.count(), 0, 'stock is never touched')
  }))
  it('adds products with sizes, tags, fields and new categories', inA(async () => {
    assert.deepEqual(await run(await table('SKU,Size or colour of SKU,Name,Price,Options,Categories,Tags,Field: Origin,Status', 'TEE,,قميص,20,,Clothes | Pantry,x | y,Beirut,Active', 'TEE-M,TEE,,22,Size: M,,,,'), { ...all, newCategories: true }), { added: 1, changed: 0, categories: 1 })
    const tee = await load('TEE')
    assert.deepEqual([tee.name, tee.status, tee.tags.length, tee.collections.length, tee.metafields[0].value, tee.variants[0].optionJson, tee.variants[0].name], ['قميص', 'ACTIVE', 2, 2, 'Beirut', '{"Size":"M"}', 'M'])
    assert.equal((await db.collectionProduct.findFirstOrThrow({ where: { productId: tee.id, collectionId: 'cat' } })).sortOrder, 1, 'last in its category')
  }))
  it('saves only what was looked at: a change since then, or a problem, saves nothing', inA(async () => {
    const t = await table('SKU,Name,Price,Status', 'OIL,,14,', 'BOWL,Bowl,5,Active'), { stamp } = await previewImport(t, all)
    await assert.rejects(applyImport(t, { ...all, asDraft: true }, stamp), key('import.err.moved'))
    await db.product.update({ where: { sku: 'OIL' }, data: { brand: 'Edited' } })
    await assert.rejects(applyImport(t, all, stamp), key('import.err.moved'))
    const bad = await table('SKU,Name,Price', 'BOWL,Bowl,5', 'DISH,,5'); await assert.rejects(applyImport(bad, all, (await previewImport(bad, all)).stamp), key('import.err.problems'))
    assert.deepEqual([await db.product.count({ where: { sku: { in: ['BOWL', 'DISH'] } } }), (await load('OIL')).basePrice], [0, 1300])
  }))
  it('the same file sent twice at once is saved once', inA(async () => {
    const t = await table('SKU,Name,Price', 'TWICE,Twice,5'), { stamp } = await previewImport(t, all)
    const results = await Promise.allSettled([1, 2, 3].map(() => applyImport(t, all, stamp)))
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  }))
  it('2,000 rows are added and then changed in few steps; one more is refused', inA(async () => {
    const lines = (price: number) => ['SKU,Name,Price,Tags', ...Array.from({ length: 2000 }, (_, i) => `BIG-${i},Item ${i},${price},t`)]
    const start = Date.now(); assert.equal((await run(await table(...lines(5)))).added, 2000); assert.equal((await run(await table(...lines(6)))).changed, 2000)
    assert.ok(Date.now() - start < 30_000, `took ${Date.now() - start} ms`)
    assert.equal(await db.product.count({ where: { sku: { startsWith: 'BIG-' }, basePrice: 600 } }), 2000)
    await assert.rejects(previewImport(await table(...lines(5), 'X,X,1,'), all), key('import.err.rows'))
  }))
  it('never sees or changes another company\'s products, though the codes are the same', async () => {
    await runAsCompany(world.b, async () => {
      const oil = await load('OIL'); assert.deepEqual([oil.name, oil.basePrice, await db.product.count(), await db.collection.count()], ['Oil of Jasmine Foods', 1250, 1, 1])
      const { file } = await exportProducts(everything, translator(messagesFor('en'))), text = JSON.stringify(await readTable(file))
      assert.match(text, /Jasmine/); assert.doesNotMatch(text, /Cedar|BIG-|TEE/)
      const t = await table('SKU,Price', 'TEE,1'), { plan } = await previewImport(t, { ...all, mode: 'update' }); assert.equal(plan.entries[0].action, 'skip', 'A\'s product is unknown to B')
    })
  })
})
