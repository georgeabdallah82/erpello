import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { costPosting } from '@/lib/accounting'
import { averageCost } from '@/lib/costs'

describe('the average cost', () => {
  it('weighs what was there and what arrived by pieces, to the nearest cent', () => {
    assert.equal(averageCost(1000, 10, 10, 20_000), 1500); assert.equal(averageCost(1000, 90, 10, 20_000), 1100)
    assert.equal(averageCost(100, 2, 1, 101), 100); assert.equal(averageCost(100, 1, 1, 101), 101, 'half a cent goes up')
  })
  it('is the delivery’s when nothing was there, or nobody knew what it cost', () => {
    assert.equal(averageCost(1000, 0, 4, 800), 200); assert.equal(averageCost(1000, -3, 4, 800), 200); assert.equal(averageCost(null, 50, 4, 800), 200)
  })
  it('counts free goods, which is not the same as no cost known', () => {
    assert.equal(averageCost(1000, 10, 10, 0), 500); assert.equal(averageCost(0, 10, 10, 10_000), 500); assert.equal(averageCost(null, 0, 5, 0), 0); assert.equal(averageCost(700, 3, 0, 0), 700)
  })
})
describe('a change of cost in the books', () => {
  const lines = (value: number, opening = 0) => { const p = costPosting({ id: 'x', date: '2026-01-01', memo: '', value, opening }), net = Object.fromEntries(p.lines.map(l => [l.account, (l.debit ?? 0) - (l.credit ?? 0)])); assert.equal(p.lines.reduce((n, l) => n + (l.debit ?? 0) - (l.credit ?? 0), 0), 0, 'balances'); return net }
  it('is a gain or a loss, except the opening stock, which is the owner’s', () => {
    assert.deepEqual(lines(500), { stock: 500, stock_adjustments: -500 }); assert.deepEqual(lines(-500), { stock: -500, stock_adjustments: 500 })
    assert.deepEqual(lines(500, 500), { stock: 500, equity: -500 }); assert.deepEqual(lines(500, 300), { stock: 500, equity: -300, stock_adjustments: -200 }); assert.deepEqual(lines(500, 700), { stock: 500, equity: -700, stock_adjustments: 200 })
  })
})
