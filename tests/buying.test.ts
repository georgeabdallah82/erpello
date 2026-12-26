import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { internationalPhone } from '@/lib/phone'
import { readLines, vatOn } from '@/lib/purchase-orders'
import { reorderList, type ReorderStock } from '@/lib/reorder'
import { readSupplier, readVatPercent } from '@/lib/suppliers'
import { UserError } from '@/lib/user-error'

const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const item = (name: string, more: Partial<ReorderStock> = {}): ReorderStock => ({ productId: name, variantId: null, name, size: null, sku: name, measure: 'PIECE', supplier: null, free: 0, coming: 0, low: 5, sold: 0, cost: null, ...more })

describe('what to reorder', () => {
  const of = (stock: ReorderStock[], days = 30) => reorderList(stock, days).map(r => [r.name, r.suggested, r.daysLeft])
  it('buys enough for the days chosen, and at least past the low level', () => {
    assert.deepEqual(of([item('fast', { free: 20, sold: 60 })]), [['fast', 40, 10]])
    assert.deepEqual(of([item('fast', { free: 20, sold: 60 })], 14), [['fast', 8, 10]])
    assert.deepEqual(of([item('slow', { free: 3 })]), [['slow', 3, null]])
    assert.deepEqual(of([item('plenty', { free: 100, sold: 30 }), item('quiet', { free: 6 })]), [])
  })
  it('counts what is already ordered, so nothing is bought twice', () => {
    assert.deepEqual(of([item('fast', { free: 20, coming: 40, sold: 60 }), item('low', { free: 1, coming: 5 })]), [])
    assert.deepEqual(of([item('fast', { free: 0, coming: 10, sold: 60 })]), [['fast', 50, 0]])
  })
  it('puts sold out first, then what runs out soonest; more came back than was sold is no sale', () => {
    assert.deepEqual(of([item('b', { free: 4, sold: 30 }), item('a', { free: 2 }), item('c', { free: 0 }), item('d', { free: 1, sold: 30 }), item('back', { free: 1, sold: -5 })]).map(r => r[0]), ['c', 'd', 'b', 'a', 'back'])
  })
})
describe('suppliers', () => {
  it('phone numbers become what WhatsApp needs, or nothing when they are not whole', () => {
    for (const [typed, country, out] of [['70 123 456', 'LB', '96170123456'], ['03/123456', 'LB', '9613123456'], ['+961 70 123 456', 'AE', '96170123456'], ['00961 3 123456', 'LB', '9613123456'], ['+961 03 123456', 'LB', '9613123456'], ['+33 6 12 34 56 78', 'LB', '33612345678'], ['+971 50 123 4567', 'AE', '971501234567'], ['050 123 4567', 'AE', ''], ['70 123', 'LB', ''], ['', 'LB', '']] as const) assert.equal(internationalPhone(typed, country), out, typed)
  })
  it('a VAT rate is a percentage with two decimals, and VAT is rounded to the cent', () => {
    assert.deepEqual([11, '11', 7.25, '', null, 0.07].map(readVatPercent), [1100, 1100, 725, 0, 0, 7])
    for (const bad of [-1, 51, 7.255, 'x', Infinity]) assert.throws(() => readVatPercent(bad), key('suppliers.err.vat'))
    assert.deepEqual([vatOn(1000, 1100), vatOn(105, 1100), vatOn(0, 1100)], [110, 12, 0])
  })
  it('reads a supplier and refuses a wrong one', () => {
    assert.equal(readSupplier({ name: '  Acme   Foods ' }).name, 'Acme Foods')
    for (const [more, error] of [[{ name: ' ' }, 'name'], [{ email: 'x' }, 'email'], [{ paymentDays: 1.5 }, 'days'], [{ paymentDays: 400 }, 'days'], [{ vatPercent: 60 }, 'vat']] as const) assert.throws(() => readSupplier({ name: 'A', ...more }), key(`suppliers.err.${error}`))
  })
})
describe('order lines', () => {
  const line = { productId: 'p', variantId: null, quantity: 2, unitCost: 100 }
  it('are whole numbers, once each, and an unknown cost stays unknown', () => {
    assert.equal(readLines([{ productId: 'p', quantity: 1 }])[0].unitCost, null); assert.equal(readLines([{ ...line, unitCost: 0 }])[0].unitCost, 0)
    for (const [lines, error] of [[[], 'purchases.err.empty'], [[line, line], 'purchases.err.twice'], [[{ ...line, unitCost: 1.5 }], 'purchases.err.cost'], [[{ ...line, unitCost: -1 }], 'purchases.err.cost'], [[{ ...line, unitCost: '5' }], 'purchases.err.cost'], [[{ ...line, quantity: 0 }], 'stock.err.quantity'], [[{ ...line, quantity: 10_000_000 }, { ...line, productId: 'q', quantity: 10_000_000 }], 'purchases.err.total'], ['x', 'error.invalid']] as const) assert.throws(() => readLines(lines), key(error), error)
  })
})
