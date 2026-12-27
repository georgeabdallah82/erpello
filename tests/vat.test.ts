import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { centsOf, lbpOf, lineAmounts, runAccount, type AccountRow } from '@/lib/receivables'
import { addLines, readRate, vatOf } from '@/lib/vat'

const line = { quantity: 3, unitPrice: 999, pack: null, measure: 'PIECE', discountBps: 0, vatBps: 1100 }
describe('VAT', () => {
  it('is inside a price or on top of it, to the nearest cent', () => {
    assert.equal(vatOf(11_100, 1100, true), 1100); assert.equal(vatOf(10_000, 1100, false), 1100); assert.equal(vatOf(11_100, 0, true), 0)
    assert.equal(vatOf(1, 1100, true), 0); assert.equal(vatOf(50, 1100, false), 6)
    // What is left without VAT, with VAT put back on, is the price again.
    for (let n = 0; n < 3000; n++) { const net = n - vatOf(n, 1100, true); assert.ok(Math.abs(net + vatOf(net, 1100, false) - n) <= 1, String(n)) }
  })
  it('is worked out for each line, and the lines add up', () => {
    const plain = { ...line, vatBps: 0 }, plus = [lineAmounts(line, false), lineAmounts(plain, false)], inside = [lineAmounts(line, true), lineAmounts(plain, true)]
    assert.deepEqual(addLines(plus, false), { net: 5994, vat: 330, total: 6324 }); assert.deepEqual(addLines(inside, true), { net: 5697, vat: 297, total: 5994 })
    for (const s of [addLines(plus, false), addLines(inside, true)]) assert.equal(s.net + s.vat, s.total)
  })
  it('follows packs, kilos and discounts', () => {
    assert.deepEqual(lineAmounts({ ...line, quantity: 24, unitPrice: 5000, pack: { name: 'Box', size: 12 }, discountBps: 1000 }, true), { total: 9000, vatAmount: 892 })
    assert.equal(lineAmounts({ ...line, quantity: 1500, unitPrice: 333, measure: 'KG' }, true).total, 500); assert.equal(lineAmounts({ ...line, discountBps: 10_000 }, false).total, 0)
  })
  it('reads a rate as typed', () => { assert.deepEqual([readRate(11), readRate('11.5'), readRate(''), readRate(51), readRate(-1), readRate('x'), readRate(11.001)], [1100, 1150, 0, null, null, null, null]) })
})
describe('pounds', () => {
  it('there and back is the same money', () => { for (const cents of [1, 99, 6660, 999_999]) for (const rate of [1000, 89_500, 10_000_000]) assert.equal(centsOf(lbpOf(cents, rate), rate), cents) })
})
describe('a customer’s statement', () => {
  it('runs by day, and what was voided counts for nothing', () => {
    const row = (id: string, day: string, amount: number, voided = false) => ({ id, day, amount, voided, createdAt: new Date(0) }) as AccountRow
    const s = runAccount(500, [row('c', '2026-03-02', -300), row('a', '2026-03-01', 1000), row('b', '2026-03-01', -9999, true)])
    assert.deepEqual(s.lines.map(l => [l.id, l.balance]), [['a', 1500], ['b', 1500], ['c', 1200]]); assert.deepEqual([s.charged, s.paid, s.closing], [1000, 300, 1200])
  })
})
