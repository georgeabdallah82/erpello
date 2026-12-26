import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { nextShare, packText, priceEach, share } from '@/lib/packs'
import { readProduct } from '@/lib/product-input'
import { goodsTotal, readLines } from '@/lib/purchase-orders'
import { UserError } from '@/lib/user-error'

const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
describe('packs', () => {
  it('parts always make up the whole, to the cent, also in very large numbers', () => {
    assert.equal(share(1000, 1, 12), 83); assert.equal(share(1, 1, 2), 1); assert.equal(share(5, 0, 0), 0)
    for (const [total, whole, steps] of [[1000, 12, [5, 4, 3]], [999_999_999, 9_999_999, [1, 3_333_333, 6_666_665]], [1, 7, [1, 1, 1, 1, 1, 1, 1]]] as [number, number, number[]][]) { let before = 0, sum = 0; for (const n of steps) { const part = nextShare(total, before, n, whole); assert.ok(part >= 0); sum += part; before += n } assert.equal(before, whole); assert.equal(sum, total) }
  })
  it('an order line in packs keeps its exact total, and the page’s price for one', () => {
    const [l] = readLines([{ productId: 'p', quantity: 3, unitCost: 1000, pack: { name: 'Box', size: 12 } }]); assert.deepEqual([l.quantity, l.unitCost, l.total], [36, 83, 3000]); assert.equal(goodsTotal([l]), 3000); assert.equal(priceEach({ quantity: 36, total: 3000, unitCost: 83, packSize: 12 }), 1000)
    assert.equal(readLines([{ productId: 'p', quantity: 3, pack: { name: 'Box', size: 12 } }])[0].unitCost, null)
    assert.throws(() => readLines([{ productId: 'p', quantity: 1_000_000, unitCost: 1, pack: { name: 'Box', size: 12 } }]), key('stock.err.quantity')); assert.throws(() => readLines([{ productId: 'p', quantity: 1, unitCost: 1, pack: { name: 'Box', size: 1 } }]), key('stock.err.quantity'))
  })
  it('says how many packs, and what is loose', () => {
    const box = { packName: 'Box', packSize: 12 }; assert.deepEqual([packText(24, box), packText(27, box), packText(5, box), packText(5, { packName: null, packSize: null })], ['2 × Box (12)', '2 × Box (12) + 3', '5', '5'])
  })
  it('a product’s packs have a name of their own and hold two pieces or more', () => {
    const read = (packs: unknown) => readProduct({ name: 'A', sku: 'A', basePrice: 1, status: 'ACTIVE', packs }).packs
    assert.deepEqual(read([{ name: ' Pallet ', size: 480 }, { name: 'Box', size: 12 }]), [{ name: 'Box', size: 12 }, { name: 'Pallet', size: 480 }]); assert.deepEqual(read(undefined), [])
    for (const [packs, k] of [[[{ name: '', size: 12 }], 'packs.err.name'], [[{ name: 'Box', size: 1 }], 'packs.err.size'], [[{ name: 'Box', size: null }], 'packs.err.size'], [[{ name: 'Box', size: 2.5 }], 'packs.err.size'], [[{ name: 'Box', size: 6 }, { name: 'box', size: 12 }], 'packs.err.twice'], [Array(11).fill({ name: 'Box', size: 12 }), 'packs.err.tooMany']] as const) assert.throws(() => read(packs), key(k), k)
  })
})
