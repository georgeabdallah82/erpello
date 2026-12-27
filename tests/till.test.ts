import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { backWorth, giveBack, offBy, poundsDue, priceSale, settle, type Paid, type SaleLine } from '@/lib/till'
import { UserError } from '@/lib/user-error'

const RATE = 89_500, opts = { rate: RATE, step: 1000, change: 'BOTH' as const }, err = (key: string) => (e: unknown) => e instanceof UserError && e.key === key
const line = (quantity: number, unitPrice: number, more: Partial<SaleLine> = {}): SaleLine => ({ quantity, unitPrice, listPrice: unitPrice, pack: null, measure: 'PIECE', vatBps: 1100, ...more })
const add = (list: number[]) => list.reduce((a, b) => a + b, 0)
describe('what a sale comes to', () => {
  it('VAT inside and on top, and what isn’t taxed', () => {
    const inside = priceSale([line(2, 1110), line(1, 500, { vatBps: 0 })], null, true); assert.deepEqual([inside.total, inside.vat, inside.given], [2720, 220, 0])
    const top = priceSale([line(1, 1000)], null, false); assert.deepEqual([top.subtotal, top.vat, top.total], [1000, 110, 1110])
  })
  it('a discount is shared to the cent, each line with its own VAT, and counts with lowered prices', () => {
    const s = priceSale([line(1, 333), line(1, 333), line(1, 334, { vatBps: 0 })], { percent: 10 }, true); assert.deepEqual([s.subtotal, s.discount, s.total, s.given], [1000, 100, 900, 100]); assert.equal(add(s.lines.map(l => l.discount)), 100); assert.equal(s.lines[2].vatAmount, 0); assert.equal(s.vat, add(s.lines.map(l => l.vatAmount)))
    assert.equal(priceSale([line(1, 800, { listPrice: 1000 })], { amount: 100 }, true).given, 300); assert.equal(priceSale([line(1, 500)], { amount: 900 }, true).total, 0)
  })
})
describe('paying', () => {
  const pay = (total: number, paid: Paid, more: object = {}) => settle(total, paid, { ...opts, ...more })
  it('in dollars, with the change in whole dollars and the cents in pounds, or as chosen', () => {
    assert.deepEqual(pay(1110, { CASH: 2000 }), { left: 0, change: { usd: 800, lbp: 80_000 }, rows: [{ method: 'CASH', amount: 2000, lbp: null }, { method: 'CASH', amount: -800, lbp: null }, { method: 'CASH_LBP', amount: -90, lbp: -80_000 }] })
    assert.deepEqual(pay(1110, { CASH: 2000 }, { change: 'USD' }).change, { usd: 890, lbp: 0 }); assert.deepEqual(pay(1110, { CASH: 2000 }, { change: 'LBP' }).change, { usd: 0, lbp: 796_000 }); assert.deepEqual(pay(1110, { CASH: 2000 }, { rate: null }).change, { usd: 890, lbp: 0 })
  })
  it('in pounds: the amount asked for pays it, and half a note short is let go', () => {
    const due = poundsDue(1110, RATE, 1000); assert.equal(due, 994_000); assert.deepEqual(pay(1110, { CASH_LBP: due }), { left: 0, change: null, rows: [{ method: 'CASH_LBP', amount: 1110, lbp: 994_000 }] })
    assert.equal(pay(1110, { CASH_LBP: 993_000 }).left, 0); assert.ok(pay(1110, { CASH_LBP: 990_000 }).left > 0); assert.throws(() => pay(1110, { CASH_LBP: 5 }, { rate: null }), err('till.err.noRate'))
  })
  it('in several ways; card, transfer and account never above the total', () => {
    const s = pay(5000, { CARD: 2000, ACCOUNT: 1000, CASH: 1000, CASH_LBP: 895_000 }); assert.equal(s.left, 0); assert.equal(add(s.rows.map(r => r.amount)), 5000); assert.equal(pay(5000, { CARD: 2000 }).left, 3000); assert.throws(() => pay(100, { CARD: 60, ACCOUNT: 50 }), err('till.err.over')); assert.throws(() => pay(100, { CASH: -1 }), err('bills.err.amount'))
  })
  it('always adds up to the total', () => {
    for (let i = 1; i < 3000; i++) { const total = i * 7 % 9973 + 1, s = settle(total, { CASH: i * 31 % 5000, CASH_LBP: i * 7919 % 900 * 1000, CARD: i % 3 ? 0 : Math.min(total, i) }, { ...opts, change: (['BOTH', 'USD', 'LBP'] as const)[i % 3] }); assert.equal(add(s.rows.map(r => r.amount)) + s.left, total, `${i}`) }
  })
})
describe('taking back', () => {
  it('in parts makes up the whole line', () => { const l = { quantity: 3, totalPrice: 1000, vatAmount: 99 }, parts = [0, 1, 2].map(n => backWorth(l, n, 1)); assert.equal(add(parts.map(p => p.total)), 1000); assert.equal(add(parts.map(p => p.vatAmount)), 99) })
  it('money goes back only as far as money came in; what was on the account goes back there', () => {
    const paid = [{ method: 'CARD', amount: 600 }, { method: 'ACCOUNT', amount: 400 }]
    assert.deepEqual(giveBack(1000, 'CASH', paid, opts), [{ method: 'CASH', amount: -600, lbp: null }, { method: 'ACCOUNT', amount: -400, lbp: null }]); assert.deepEqual(giveBack(500, 'ACCOUNT', paid, opts), [{ method: 'ACCOUNT', amount: -500, lbp: null }]); assert.deepEqual(giveBack(500, 'CASH_LBP', paid, opts), [{ method: 'CASH_LBP', amount: -500, lbp: -447_000 }])
    assert.throws(() => giveBack(600, 'CARD', [{ method: 'CARD', amount: 100 }, { method: 'CASH', amount: 900 }], opts), err('till.err.route'))
  })
  it('a drawer off in both kinds of money', () => { assert.equal(offBy(-100, 89_500, RATE), 0); assert.equal(offBy(50, -895_000, RATE), -950); assert.equal(offBy(5, 0, null), 5) })
})
