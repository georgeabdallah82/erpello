import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { twoCompanies } from './setup'
import { isInStoreCode } from '@/lib/barcode-codes'
import { deleteCategory, saveCategory } from '@/lib/categories-server'
import { runAsCompany } from '@/lib/company/current'
import { deleteOptionList, optionLists, saveOptionList } from '@/lib/option-lists-server'
import { messagesFor, translator } from '@/lib/i18n'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { applyImport, exportProducts, previewImport } from '@/lib/product-import'
import { readTable } from '@/lib/table-file'
import { createProduct, updateProduct } from '@/lib/products'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

// Numbers and barcodes given by Erpello, categories inside categories, and lists of sizes and colours.
const db = guardWrites(prisma.db), world = twoCompanies(async () => {}), inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const raw = (more: object = {}) => ({ name: 'Suit', basePrice: 1000, status: 'ACTIVE', ...more })
const make = async (more: object = {}, barcodes = true) => { const { id } = await createProduct(readProduct(raw(more), true), { barcodes }); return load(id) }
const load = (id: string) => db.product.findUniqueOrThrow({ where: { id }, include: { variants: { orderBy: { sku: 'asc' } }, collections: true } })
const size = (value: string, more: object = {}) => ({ options: { Size: value }, suffix: value, ...more })

describe('codes given by themselves', () => {
  it('an item gets the next number and a barcode a scanner reads; one typed is kept', inA(async () => {
    const one = await make(), two = await make({ sku: 'MINE', barcode: '4006381333931' }), three = await make()
    assert.deepEqual([one.sku, two.sku, three.sku], ['100001', 'MINE', '100002']); assert.equal(two.barcode, '4006381333931')
    assert.ok(isInStoreCode(one.barcode) && isInStoreCode(three.barcode) && one.barcode !== three.barcode)
    assert.equal((await make({}, false)).barcode, null, 'only when asked')
  }))
  it('each size gets its own, from its code; the product itself needs none', inA(async () => {
    const p = await make({ sku: 'TUX', variants: [size('50'), size('52', { sku: 'OWN' }), size('54', { suffix: '' }), size('56', { barcode: '777' })] })
    assert.deepEqual(p.variants.map(v => [v.name, v.sku]), [['52', 'OWN'], ['54', 'TUX-1'], ['50', 'TUX-50'], ['56', 'TUX-56']])
    assert.equal(p.barcode, null); assert.equal(p.variants[3].barcode, '777'); assert.equal(new Set(p.variants.map(v => v.barcode)).size, 4); assert.ok(p.variants.slice(0, 3).every(v => isInStoreCode(v.barcode)))
    // A size added later gets one too, and the others keep theirs.
    const same = p.variants.map(v => ({ id: v.id, sku: v.sku, barcode: v.barcode, options: JSON.parse(v.optionJson) }))
    await updateProduct(p.id, readProduct(raw({ sku: 'TUX', variants: [...same, size('58')] }), true), p.updatedAt.toISOString(), { barcodes: true })
    const after = await load(p.id); assert.ok(isInStoreCode(after.variants.find(v => v.sku === 'TUX-58')!.barcode)); for (const v of p.variants) assert.equal(after.variants.find(x => x.id === v.id)!.barcode, v.barcode)
  }))
  it('a number someone used by hand is passed over, and ten people saving at once get ten', inA(async () => {
    const now = Math.max(...(await db.product.findMany({ where: { sku: { startsWith: '1' } } })).map(p => Number(p.sku))); await make({ sku: 'HAND', barcode: String(now + 5) })
    const made = await Promise.all(Array.from({ length: 10 }, () => make())); assert.deepEqual(made.map(p => Number(p.sku)).sort(), Array.from({ length: 10 }, (_, i) => now + 6 + i)); assert.equal(new Set(made.map(p => p.barcode)).size, 10)
  }))
})

describe('categories inside categories', () => {
  const names = async (id: string) => (await db.collectionProduct.findMany({ where: { productId: id }, include: { collection: true } })).map(c => c.collection.name).sort()
  it('a product joins those above, follows when one moves, and stays when one goes', inA(async () => {
    const add = async (name: string, parentId = '') => (await saveCategory('', { name, parentId })).id
    const suit = await add('Suit'), blazer = await add('Blazer'), tuxedo = await add('Tuxedo', suit), velvet = await add('Velvet', tuxedo), basic = await add('Basic', suit)
    await add('Basic', blazer); await assert.rejects(add('basic', blazer), key('categories.err.taken')); await assert.rejects(add('a > b'), key('categories.err.sign'))
    assert.deepEqual((await db.collection.findMany({ where: { id: { in: [suit, tuxedo] } }, orderBy: { name: 'asc' } })).map(c => c.tillHidden), [false, true])
    const p = await make({ categoryIds: [velvet] }), both = await make({ categoryIds: [velvet, basic] }); assert.deepEqual(await names(p.id), ['Suit', 'Tuxedo', 'Velvet'])
    await assert.rejects(add('Deeper', velvet), key('categories.err.deep')); await assert.rejects(saveCategory(suit, { name: 'Suit', parentId: blazer }), key('categories.err.deep')); await assert.rejects(saveCategory(suit, { name: 'Suit', parentId: velvet }), key('categories.err.loop'))
    await saveCategory(tuxedo, { name: 'Tuxedo', parentId: blazer }); assert.deepEqual(await names(p.id), ['Blazer', 'Tuxedo', 'Velvet']); assert.deepEqual(await names(both.id), ['Basic', 'Blazer', 'Suit', 'Tuxedo', 'Velvet'], 'Basic keeps it in Suit')
    await saveCategory(tuxedo, { name: 'Black tie' }); assert.equal((await db.collection.findUniqueOrThrow({ where: { id: tuxedo } })).parentId, blazer, 'without saying where, it stays')
    await deleteCategory(tuxedo); assert.equal((await db.collection.findUniqueOrThrow({ where: { id: velvet } })).parentId, blazer); assert.deepEqual(await names(p.id), ['Blazer', 'Velvet'])
  }))
  it('a file names them by path, adds what is missing, and comes back unchanged', inA(async () => {
    const options = { mode: 'all' as const, asDraft: false, newCategories: true }, csv = (...lines: string[]) => readTable(new TextEncoder().encode(lines.join('\n')))
    const first = await csv('SKU,Name,Price,Categories', 'IMP,Sock,5,Socks > Wool > Thick | Suit > Basic'), looked = await previewImport(first, options); assert.deepEqual(looked.plan.newCategories, ['Socks', 'Socks > Wool', 'Socks > Wool > Thick'])
    await applyImport(first, options, looked.stamp); const p = await db.product.findUniqueOrThrow({ where: { sku: 'IMP' } }); assert.deepEqual(await names(p.id), ['Basic', 'Socks', 'Suit', 'Thick', 'Wool'])
    const { file } = await exportProducts({ sku: 'IMP' }, translator(messagesFor('en'))), back = await readTable(file); assert.deepEqual(back.rows[0].cells[back.headers.indexOf('Categories')].split(' | ').sort(), ['Socks > Wool > Thick', 'Suit > Basic']); assert.deepEqual((await previewImport(back, options)).plan.entries.map(e => e.action), ['same'])
    assert.deepEqual((await previewImport(await csv('SKU,Categories', 'IMP,Suit > Basic | socks > wool > thick'), options)).plan.entries.map(e => e.action), ['same'])
    assert.ok((await previewImport(await csv('SKU,Categories', 'IMP,Basic'), { ...options, newCategories: false })).plan.entries[0].problems.length, 'two are called Basic, so the path is needed')
  }))
})

describe('lists of sizes and colours', () => {
  it('are saved in order, changed and deleted, and company B neither sees nor changes them', async () => {
    const id = await runAsCompany(world.a, async () => {
      const list = await saveOptionList('', { name: 'Shirts', option: 'Size', values: [{ name: 'M' }, { name: 'S', code: '01' }] }); await assert.rejects(saveOptionList('', { name: 'shirts', option: 'Size', values: [{ name: 'S' }] }), key('optionLists.err.taken'))
      await saveOptionList(list.id, { name: 'Shirts', option: 'Size', values: [{ name: 'S', code: '01' }, { name: 'M' }, { name: 'L' }] }); assert.deepEqual((await optionLists())[0].values.map(v => v.name), ['S', 'M', 'L']); return list.id
    })
    const suit = await runAsCompany(world.a, async () => (await db.collection.findFirstOrThrow({ where: { name: 'Suit' } })).id)
    await runAsCompany(world.b, async () => {
      assert.deepEqual(await optionLists(), []); await assert.rejects(saveOptionList(id, { name: 'X', option: 'Size', values: [{ name: 'S' }] }), key('optionLists.err.gone')); await assert.rejects(deleteOptionList(id), key('optionLists.err.gone'))
      await assert.rejects(saveCategory(suit, { name: 'X' }), key('categories.err.gone')); await assert.rejects(saveCategory('', { name: 'X', parentId: suit }), key('categories.err.gone')); await assert.rejects(deleteCategory(suit), key('categories.err.gone'))
      assert.equal((await make()).sku, '100001', 'its numbers start by themselves')
    })
    await runAsCompany(world.a, async () => { await deleteOptionList(id); assert.deepEqual(await optionLists(), []); assert.equal(await db.optionListValue.count(), 0) })
  })
})
