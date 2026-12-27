import assert from 'node:assert/strict'
import { it } from 'node:test'
import { listPrice, type ListForPricing } from '@/lib/list-price'

const BOX = { name: 'Box', size: 12 }, item = { productId: 'p', variantId: 's' as string | null, own: 1000, measure: 'PIECE' }
const row = (price: number, variantId: string | null = null, pack: typeof BOX | null = null) => ({ productId: 'p', variantId, packName: pack?.name ?? null, packSize: pack?.size ?? null, price })
const list = (discountBps: number, ...items: ReturnType<typeof row>[]): ListForPricing => ({ id: 'l', name: 'L', discountBps, items })
it('a price for the size goes first, then the product\'s, then the percentage, then the normal price', () => {
  assert.deepEqual(listPrice(null, item), { price: 1000, from: 'own' }); assert.deepEqual(listPrice(list(0), item), { price: 1000, from: 'own' }); assert.deepEqual(listPrice(list(1250), item), { price: 875, from: 'discount' })
  assert.deepEqual(listPrice(list(1250, row(800)), item), { price: 800, from: 'list' }); assert.deepEqual(listPrice(list(1250, row(800), row(700, 's')), item), { price: 700, from: 'list' }); assert.deepEqual(listPrice(list(0, row(700, 'other')), item), { price: 1000, from: 'own' })
})
it('a pack costs what the list says, else what is in it', () => {
  assert.equal(listPrice(null, item, BOX).price, 12_000); assert.equal(listPrice(list(1000), item, BOX).price, 10_800); assert.equal(listPrice(list(1000, row(800)), item, BOX).price, 9_600); assert.equal(listPrice(list(1000, row(800), row(9000, null, BOX)), item, BOX).price, 9_000)
  assert.equal(listPrice(list(0, row(9000, null, BOX)), item).price, 1000, 'a price for the box says nothing about a piece'); assert.equal(listPrice(list(0, row(9000, null, { name: 'Box', size: 24 })), item, BOX).price, 12_000, 'nor about another box')
  assert.equal(listPrice(null, { ...item, own: 899, measure: 'KG' }, { name: 'Sack', size: 2500 }).price, 2248)
})
it('rounds to the nearest cent', () => { assert.equal(listPrice(list(3333), { ...item, own: 999 }).price, 666); assert.equal(listPrice(list(5000), { ...item, own: 1 }).price, 1) })
