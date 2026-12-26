import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { billPosting, costPosting, isBalanced, net } from '@/lib/accounting'
import { splitAmount } from '@/lib/landed'

describe('splitting freight and customs', () => {
  it('follows the weights, to the cent, and always makes up the whole', () => {
    assert.deepEqual(splitAmount(100, [1, 1, 1]), [33, 34, 33]); assert.deepEqual(splitAmount(1000, [3000, 1000]), [750, 250]); assert.deepEqual(splitAmount(1, [5, 5, 5])!.filter(Boolean), [1]); assert.deepEqual(splitAmount(500, [0, 7]), [0, 500])
    for (const [amount, weights] of [[999_999_999, [1, 999_999_999, 7, 0, 123_456_789]], [1_000_000_000, Array.from({ length: 500 }, (_, i) => i * 1_999_999)], [7, Array(500).fill(3)]] as [number, number[]][]) { const parts = splitAmount(amount, weights)!; assert.equal(parts.reduce((a, b) => a + b, 0), amount); assert.ok(parts.every(p => p >= 0 && Number.isInteger(p))) }
  })
  it('says when nothing has a weight', () => assert.equal(splitAmount(100, [0, 0]), null))
})
it('the bill and the new costs together: what is in stock is stock, the rest is a cost of what was sold', () => {
  const bill = billPosting({ id: 'b', number: 'BILL-1', supplier: 'Port', date: '2026-01-01', total: 1110, vat: 110, voided: false, landed: true }), cost = costPosting({ id: 'c', date: '2026-01-01', memo: '', value: 600, opening: 0, landed: true })
  assert.ok(isBalanced(bill.lines) && isBalanced(cost.lines)); assert.deepEqual(Object.fromEntries(net([...bill.lines, ...cost.lines])), { cogs: 400, vat_input: 110, payable: -1110, stock: 600 })
})
