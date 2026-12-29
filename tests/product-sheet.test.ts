import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseMoney, planImport, readSheet, summary, type Catalog, type Options, type Stored } from '@/lib/product-sheet'
import { readTable } from '@/lib/table-file'
import { UserError } from '@/lib/user-error'
import { buildXlsx, readXlsx } from '@/lib/xlsx'

const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const csv = (...lines: string[]) => new TextEncoder().encode(lines.join('\n'))
const cup: Stored = {
  id: 'p1', measure: 'PIECE', updatedAt: new Date(0), sku: 'CUP', name: 'Cup', status: 'ACTIVE', basePrice: 4000, compareAtPrice: null, costPrice: 1500, barcode: '111', description: 'A nice cup', brand: null, vendor: null, productType: null,
  weight: null, weightUnit: null, taxId: null, serials: false, trackInventory: true, continueSellingWhenOutOfStock: false, requiresShipping: true, images: [], tags: [{ value: 'kitchen' }], collections: [{ collectionId: 'c1' }], metafields: [{ definitionId: 'f1', value: 'Koura' }],
  packs: [{ name: 'Box' }], codes: [],
  variants: [{ id: 'v1', name: 'S', sku: 'CUP-S', barcode: null, optionJson: '{"Size":"S"}', price: 4200, compareAtPrice: null, costPrice: null }],
}
const catalog: Catalog = { products: [cup], categories: [{ id: 'c1', name: 'Kitchen' }, { id: 'c2', name: 'New in' }], taxes: [{ id: 'vat', name: null }, { id: 'exempt', name: null }, { id: 't1', name: 'Reduced' }], fields: [{ id: 'f1', name: 'Origin', type: 'single_line_text_field' }, { id: 'f2', name: 'Harvest', type: 'date' }], owners: [{ code: 'CUP', productId: 'p1', name: 'Cup' }, { code: '999', productId: 'p9', name: 'Plate' }] }
const plan = async (lines: string[], options: Partial<Options> = {}) => planImport(readSheet(await readTable(csv(...lines)), catalog.fields), catalog, { mode: 'all', asDraft: true, newCategories: false, ...options })
const changes = (p: Awaited<ReturnType<typeof plan>>, i = 0) => p.entries[i].changes.map(c => [c.label, c.from, c.to])
const problems = (p: Awaited<ReturnType<typeof plan>>) => p.entries.map(e => e.problems.map(x => x.key).join())

describe('spreadsheet files', () => {
  it('an Excel file keeps text, zeros in front, long codes, formulas as text, Arabic and line breaks', async () => {
    const rows = [['SKU', 'Name', 'Price'], ['00123', '=1+1', 12.5], ['4006381333931', 'زيت & "زيتون"\nCold <pressed>', 0.1], [null, '', 3]]
    assert.deepEqual((await readXlsx(await buildXlsx([{ name: 'A', rows, textColumns: [0] }, { name: 'B', rows: [['other']] }]))).map(r => r.cells), [['SKU', 'Name', 'Price'], ['00123', '=1+1', '12.5'], ['4006381333931', 'زيت & "زيتون"\nCold <pressed>', '0.1'], ['', '', '3']])
  })
  it('CSV: commas, semicolons or tabs, quotes, line breaks in a cell, empty lines', async () => {
    for (const c of [',', ';', '\t']) {
      const table = await readTable(csv(`\ufeffSKU${c}Name\r`, `A${c}"Cup${c} ""red""\nbig"\r`, '\r', `B${c}Bowl\r`))
      assert.deepEqual(table, { headers: ['SKU', 'Name'], rows: [{ line: 2, cells: ['A', `Cup${c} "red"\nbig`] }, { line: 4, cells: ['B', 'Bowl'] }] })
    }
  })
  it('refuses what it can\'t read, by name, and a small file that unpacks into a huge one', async () => {
    await assert.rejects(readTable(csv('SKU', '"A')), key('import.err.quote'))
    await assert.rejects(readTable(csv('SKU,sku', 'A,B')), key('import.err.columnTwice'))
    await assert.rejects(readTable(csv('SKU')), key('import.err.empty'))
    await assert.rejects(readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0])), key('import.err.unreadable'))
    await assert.rejects(readTable(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), key('import.err.unreadable'))
    await assert.rejects(readTable(new Uint8Array(3 * 1024 * 1024 + 1)), key('import.err.size'))
    const bomb = await buildXlsx([{ name: 'A', rows: [['SKU'], ['x'.repeat(30 * 1024 * 1024)]] }])
    assert.ok(bomb.length < 100_000); await assert.rejects(readTable(bomb), key('import.err.size'))
  })
  it('prices are dollars, in either kind of digits; anything unclear is refused', () => {
    for (const [raw, cents] of [['45', 4500], ['$1,250.50', 125050], ['12,50', 1250], ['١٢٫٥', 1250], ['45 USD', 4500], ['0', 0]] as const) assert.equal(parseMoney(raw), cents, raw)
    for (const raw of ['abc', '-5', '1.250,50', '90000 LBP', '5 €', '']) assert.equal(parseMoney(raw), null, raw)
  })
})

describe('what an import would do', () => {
  it('only filled-in cells in known columns change anything', async () => {
    const p = await plan(['SKU,Price,Name,Description,Colour', 'CUP,45.00,Cup,,red'])
    assert.deepEqual(changes(p), [['products.price', { cents: 4000 }, { cents: 4500 }]])
    assert.deepEqual([p.saves[0].next.description, p.saves[0].next.tags, p.saves[0].next.categoryIds, p.saves[0].next.variants[0].price, p.saves[0].next.fields[0].value], ['A nice cup', ['kitchen'], ['c1'], 4200, 'Koura'])
    const same = await plan(['SKU,Price', 'CUP,40']); assert.deepEqual([same.entries[0].action, same.saves.length], ['same', 0])
    assert.deepEqual(readSheet(await readTable(csv('SKU,Colour,Stock', 'CUP,red,5')), []), { ignored: ['Colour'], stock: true, rows: [{ line: 2, values: { sku: 'CUP' }, fields: {}, problems: [] }] })
  })
  it('Arabic column names and words mean the same', async () => {
    const p = await plan(['رمز المنتج (SKU),الحالة,تخضع للضريبة,حقل: Harvest', 'CUP,مسودة,لا,46310'])
    assert.deepEqual(changes(p).map(c => c[2]), [{ key: 'products.status.DRAFT' }, { key: 'taxes.exempt' }, '2026-10-15'])
  })
  it('new products need a name and a price, and start as drafts unless told otherwise', async () => {
    const lines = ['SKU,Name,Price,Status', 'BOWL,Bowl,12.5,Active', 'BAD,,3,', 'BAD2,Dish,,']
    const p = await plan(lines); assert.deepEqual(problems(p), ['', 'products.err.name', 'import.err.price']); assert.equal(p.saves[0].next.status, 'DRAFT'); assert.equal(p.entries[0].notes[0].key, 'import.note.draft')
    assert.equal((await plan(lines, { asDraft: false })).saves[0].next.status, 'ACTIVE')
  })
  it('sizes: a new one, a changed one, one found by its own SKU, and one with nowhere to go', async () => {
    const p = await plan(['SKU,Size or colour of SKU,Name,Price,Options', 'CUP-S,,,43,', 'CUP-M,CUP,,,Size: M', 'TEE,,Tee,20,', 'TEE-1,TEE,,21,Size: L | Colour: Red', 'X-1,NOPE,,,Size: S', 'CUP-L,CUP,,5,'])
    assert.deepEqual(problems(p), ['', '', '', '', 'import.err.noParent', 'import.err.newOptions'])
    const ok = await plan(['SKU,Size or colour of SKU,Name,Price,Options', 'CUP-S,,,43,', 'CUP-M,CUP,,,Size: M', 'TEE,,Tee,20,', 'TEE-1,TEE,,21,Size: L | Colour: Red'])
    assert.deepEqual(ok.entries.map(e => [e.name, e.variant, e.action]), [['Cup', 'S', 'update'], ['Cup', 'M', 'create'], ['Tee', null, 'create'], ['Tee', 'L / Red', 'create']])
    assert.deepEqual(ok.saves[0].next.variants.map(v => [v.id, v.sku, v.price]), [['v1', 'CUP-S', 4300], [null, 'CUP-M', null]])
  })
  it('a code belongs to one item, in the file and in what is saved', async () => {
    assert.deepEqual(problems(await plan(['SKU,Name,Price,Barcode', 'A,A,1,999', 'B,B,1,555', 'C,C,1,555', 'D,D,1,CUP', 'E,E,1,5.28E+12', 'A,A,1,'])), ['products.err.codeTaken', 'products.err.codeTaken', 'products.err.codeTaken', 'products.err.codeTaken', 'import.err.longNumber', 'import.err.skuTwice'])
    // Taking a code from a product that gives it up in the same file is fine.
    assert.deepEqual(problems(await plan(['SKU,Name,Price,Barcode', 'CUP,,,222', 'NEW,New,1,111'])), ['', ''])
  })
  it('wrong values are named, and the product page\'s own rules hold', async () => {
    assert.deepEqual(problems(await plan(['SKU,Price,Price before discount,VAT applies,Status,Categories,Field: Harvest,Weight unit', 'CUP,1,,,,,,', 'CUP-S,abc,,,,,,'])), ['', 'import.err.money'])
    for (const [cell, k] of [[',30,,,,,', 'products.err.compare'], [',,maybe,,,,', 'import.err.tax'], [',,,sold,,,', 'import.err.status'], [',,,,Garden,,', 'import.err.category'], [',,,,,2026-13-01,', 'fields.err.value'], [',,,,,,stone', 'import.err.unit']]) assert.deepEqual(problems(await plan(['SKU,Price,Price before discount,VAT applies,Status,Categories,Field: Harvest,Weight unit', `CUP,${cell}`])), [k])
  })
  it('categories: by name in any case, replaced as written, and added only when asked', async () => {
    assert.deepEqual((await plan(['SKU,Categories', 'CUP,new IN | kitchen'])).saves[0].next.categoryIds, ['c2', 'c1'])
    const p = await plan(['SKU,Categories', 'CUP,Garden | garden'], { newCategories: true }); assert.deepEqual([p.newCategories, p.saves[0].next.categoryIds], [['Garden'], ['new:garden']])
  })
  it('only new or only changes leaves the other rows out, sizes included', async () => {
    const lines = ['SKU,Size or colour of SKU,Name,Price', 'CUP,,,45', 'CUP-S,CUP,,45', 'BOWL,,Bowl,12']
    assert.deepEqual((await plan(lines, { mode: 'new' })).entries.map(e => e.action), ['skip', 'skip', 'create'])
    assert.deepEqual(summary((await plan(lines, { mode: 'update' })).entries), { create: 0, update: 2, same: 0, skip: 1, problem: 0 })
  })
})
