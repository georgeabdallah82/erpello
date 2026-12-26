import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { changeError, newCompareAt, newPrice, previewPrices, roundPrice, type PriceChange } from '@/lib/bulk-prices'

const change = (c: Partial<PriceChange>): PriceChange => ({ mode: 'up-percent', value: 10, rounding: 'none', compareAt: 'keep', ...c })
describe('changing many prices', () => {
  it('percent, amount, set, and rounding', () => {
    assert.equal(newPrice(1250, change({})), 1375)
    assert.equal(newPrice(1250, change({ rounding: 'whole' })), 1400)
    assert.equal(newPrice(1250, change({ rounding: 'ninety-nine' })), 1399)
    assert.equal(newPrice(1250, change({ mode: 'down-amount', value: 250 })), 1000)
    assert.equal(newPrice(1250, change({ mode: 'set', value: 999 })), 999)
    assert.equal(roundPrice(1230, 'ninety-nine'), 1199)
    assert.equal(roundPrice(40, 'whole'), 100, 'never rounds down to free')
  })
  it('the price before discount follows the choice, and is dropped when it is no longer higher', () => {
    assert.equal(newCompareAt(2000, 1375, change({})), 2000)
    assert.equal(newCompareAt(2000, 1375, change({ compareAt: 'same' })), 2200)
    assert.equal(newCompareAt(2000, 1375, change({ compareAt: 'remove' })), null)
    assert.equal(newCompareAt(1300, 1375, change({})), null)
  })
  it('marks prices under cost and prices that would be zero', () => {
    const item = { kind: 'product' as const, id: 'p', productId: 'p', name: 'A', variant: '', compareAt: null }
    const rows = previewPrices([{ ...item, price: 1000, cost: 800 }, { ...item, price: 200, cost: null }], change({ mode: 'down-amount', value: 300 }))
    assert.equal(rows[0].newPrice, 700)
    assert.deepEqual(rows.map(r => [r.belowCost, r.problem]), [[true, false], [false, true]])
  })
  it('refuses a change that makes no sense', () => {
    assert.equal(changeError(change({ mode: 'down-percent', value: 100 })), 'prices.err.free')
    assert.equal(changeError(change({ value: 0 })), 'prices.err.value'); assert.equal(changeError(change({ value: NaN })), 'prices.err.value')
    assert.equal(changeError(change({ mode: 'set', value: 1.5 })), 'products.err.price')
    assert.equal(changeError(change({})), null)
  })
})
