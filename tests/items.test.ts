import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { above, below, categoryTree, deepest, withAbove } from '@/lib/category-tree'
import { codeIn, listOf, readOptionList, type OptionList } from '@/lib/option-lists'
import { readProduct } from '@/lib/product-input'
import { UserError } from '@/lib/user-error'

const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
describe('categories inside categories', () => {
  const rows = [{ id: 't', name: 'Tuxedo', parentId: 's' }, { id: 's', name: 'Suit', parentId: null }, { id: 'b', name: 'Blazer', parentId: null }, { id: 'v', name: 'Velvet', parentId: 't' }, { id: 'x', name: 'Lost', parentId: 'gone' }]
  it('stand in the order of a tree, each under its path', () => assert.deepEqual(categoryTree(rows).map(c => [c.path, c.depth]), [['Blazer', 0], ['Lost', 0], ['Suit', 0], ['Suit > Tuxedo', 1], ['Suit > Tuxedo > Velvet', 2]]))
  it('one brings those above it, and taking those away leaves it alone', () => {
    assert.deepEqual([above(rows, 'v'), below(rows, 's'), withAbove(rows, ['v', 'b'])], [['t', 's'], ['t', 'v'], ['v', 't', 's', 'b']])
    assert.deepEqual(deepest(rows, ['s', 't', 'v', 'b']), ['v', 'b'])
  })
  it('a loop never hangs', () => assert.deepEqual(above([{ id: 'a', name: 'a', parentId: 'b' }, { id: 'b', name: 'b', parentId: 'a' }], 'a'), ['b', 'a']))
})
describe('lists of sizes and colours', () => {
  const lists: OptionList[] = [{ id: '1', name: 'Shirts', option: 'Size', values: [{ name: '50', code: null }, { name: 'X Large', code: 'XL' }] }, { id: '2', name: 'Colours', option: 'Colour', values: [{ name: 'أحمر', code: null }] }]
  it('are read clean, and refused with a comma, a wrong code or the same thing twice', () => {
    const list = (...values: object[]) => ({ name: ' Shirts ', option: 'Size', values })
    assert.deepEqual(readOptionList(list({ name: ' S ', code: 's' }, { name: '', code: '' }, { name: 'M' })), { name: 'Shirts', option: 'Size', values: [{ name: 'S', code: 'S' }, { name: 'M', code: null }] })
    for (const [k, ...values] of [['values'], ['values', { code: 'X' }], ['comma', { name: 'S, M' }], ['comma', { name: 'س، م' }], ['code', { name: 'S', code: 'S-1' }], ['twice', { name: 'S' }, { name: 's' }], ['twice', { name: 'S', code: '1' }, { name: 'M', code: '1' }]] as [string, ...object[]][]) assert.throws(() => readOptionList(list(...values)), key(`optionLists.err.${k}`))
    assert.throws(() => readOptionList({ name: 'x', values: [{ name: 'S' }] }), key('optionLists.err.name'))
  })
  it('a product finds the list its choices came from, unless they are typed', () => {
    assert.equal(listOf(lists, 'size', ['50', 'x large'])?.id, '1'); assert.equal(listOf(lists, 'Size', ['50', '52']), undefined); assert.equal(listOf(lists, 'Size', ['50'], 'typed'), undefined); assert.equal(listOf(lists, '', [], '2')?.id, '2')
  })
  it('a choice adds its code, or its name, or nothing', () => assert.deepEqual([codeIn(lists[0], 'X Large'), codeIn(lists[0], '50'), codeIn(lists[1], 'أحمر')], ['XL', '50', '']))
})
it('an empty SKU passes only where Erpello may give one', () => {
  const raw = { name: 'Suit', basePrice: 100, status: 'ACTIVE', variants: [{ options: { Size: '50' }, suffix: '50' }] }
  assert.throws(() => readProduct(raw), key('products.err.sku')); assert.throws(() => readProduct({ ...raw, sku: 'S' }), key('products.err.variantSku'))
  assert.deepEqual([readProduct(raw, true).sku, readProduct(raw, true).variants[0].suffix], ['', '50'])
})
