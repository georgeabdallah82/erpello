import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isBalanced, pointsPosting } from '@/lib/accounting'
import { rangeOf } from '@/lib/date-range'
import { earns } from '@/lib/points-server'
import { ALL_DAYS, WHOLE_DAY, clockIn, isOn, promote, type Promo, type PromoLine } from '@/lib/promotions'
import { giveBack, priceSale, settle } from '@/lib/till'
import { UserError } from '@/lib/user-error'

const promo = (id: string, more: Partial<Promo> = {}): Promo => ({ id, name: id, kind: 'PERCENT', percentBps: 1000, buyCount: null, getCount: null, everything: false, products: [], categories: [], startsOn: '', endsOn: '', days: ALL_DAYS, fromMinute: 0, toMinute: WHOLE_DAY, ...more })
const buy = (id: string, buyCount: number, getCount: number, more: Partial<Promo> = {}) => promo(id, { kind: 'BUY_GET', percentBps: 10_000, buyCount, getCount, everything: true, ...more })
const line = (productId: string, quantity: number, unitPrice: number, more: Partial<PromoLine> = {}): PromoLine => ({ productId, categories: [], quantity, unitPrice, pack: null, measure: 'PIECE', lowered: false, ...more })
const now = clockIn('UTC', new Date('2027-01-13T12:00:00Z')), cuts = (lines: PromoLine[], promos: Promo[]) => promote(lines, promos, now).map(c => c && [c.id, c.cut])
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k

describe('when a promotion is on', () => {
  it('goes by the clock of the company, not of the server', () => {
    assert.deepEqual(clockIn('Asia/Beirut', new Date('2027-01-12T22:30:00Z')), { day: '2027-01-13', weekday: 3, minute: 30 }); assert.deepEqual(clockIn('UTC', new Date('2027-01-12T22:30:00Z')), { day: '2027-01-12', weekday: 2, minute: 1350 })
  })
  it('its days, weekdays and hours: the first and last day count, the last minute does not', () => {
    const on = (more: Partial<Promo>) => isOn(promo('a', more), now)
    assert.ok(on({})); assert.ok(on({ startsOn: '2027-01-13', endsOn: '2027-01-13' })); assert.ok(!on({ startsOn: '2027-01-14' })); assert.ok(!on({ endsOn: '2027-01-12' }))
    assert.ok(on({ days: 1 << 3 })); assert.ok(!on({ days: ALL_DAYS ^ (1 << 3) })); assert.ok(on({ fromMinute: 720, toMinute: 721 })); assert.ok(!on({ fromMinute: 660, toMinute: 720 })); assert.ok(!on({ fromMinute: 721 }))
  })
})
describe('what a promotion takes off', () => {
  it('a percentage off its items and its categories; the best one, once', () => {
    const lines = [line('tea', 3, 333), line('oil', 1, 1000, { categories: ['food'] }), line('pen', 1, 100)]
    assert.deepEqual(cuts(lines, [promo('a', { products: ['tea'] }), promo('b', { categories: ['food'], percentBps: 2000 }), promo('c', { products: ['oil'] })]), [['a', 100], ['b', 200], null])
  })
  it('a pack counts at its price, goods by weight at theirs, and a price lowered by hand gets nothing', () => {
    assert.deepEqual(cuts([line('tea', 12, 900, { pack: { name: 'Box', size: 6 } }), line('rice', 1500, 200, { measure: 'KG' }), line('oil', 1, 500, { lowered: true })], [promo('a', { everything: true })]), [['a', 180], ['a', 30], null])
  })
  it('buy some, get some: whole groups, the cheapest are free, over several lines', () => {
    const two = buy('g', 2, 1); assert.deepEqual(cuts([line('a', 2, 500)], [two]), [null]); assert.deepEqual(cuts([line('a', 3, 500)], [two]), [['g', 500]]); assert.deepEqual(cuts([line('a', 7, 500)], [two]), [['g', 1000]])
    assert.deepEqual(cuts([line('a', 2, 500), line('b', 1, 300)], [two]), [null, ['g', 300]]); assert.deepEqual(cuts([line('a', 5, 500), line('b', 1, 300)], [two]), [['g', 500], ['g', 300]])
    assert.deepEqual(cuts([line('a', 2, 501)], [buy('h', 1, 1, { percentBps: 5000 })]), [['h', 251]])
    assert.deepEqual(cuts([line('a', 12, 500, { pack: { name: 'Box', size: 6 } }), line('b', 3000, 500, { measure: 'KG' })], [two]), [null, null], 'packs and weight don’t count')
  })
  it('a group offer wins only where it takes more off than the percentages would, and items it leaves keep theirs', () => {
    const ten = promo('ten', { everything: true }), half = promo('half', { everything: true, percentBps: 5000 }), two = buy('g', 2, 1, { everything: false, products: ['a'] })
    assert.deepEqual(cuts([line('a', 3, 500), line('b', 1, 300)], [ten, two]), [['g', 500], ['ten', 30]]); assert.deepEqual(cuts([line('a', 3, 500)], [half, two]), [['half', 750]])
  })
  it('the same whatever order the promotions come in, and never more than the line', () => {
    const lines = [line('a', 4, 700), line('b', 3, 200), line('c', 1, 900)], all = [promo('p', { everything: true }), buy('x', 2, 1), buy('y', 1, 1, { percentBps: 5000 }), promo('q', { products: ['c'], percentBps: 3000 })]
    const one = cuts(lines, all); for (let i = 1; i < all.length; i++) assert.deepEqual(cuts(lines, [...all.slice(i), ...all.slice(0, i)]), one); one.forEach((c, i) => assert.ok(!c || (c[1] as number) <= lines[i].quantity * lines[i].unitPrice))
  })
  it('comes before a discount, and doesn’t count toward what a cashier may take off', () => {
    const sums = priceSale([{ quantity: 2, unitPrice: 1000, listPrice: 1000, pack: null, measure: 'PIECE', vatBps: 1100, cut: 500 }, { quantity: 1, unitPrice: 500, listPrice: 500, pack: null, measure: 'PIECE', vatBps: 1100 }], { percent: 10 }, true)
    assert.deepEqual([sums.subtotal, sums.discount, sums.total, sums.given], [2000, 200, 1800, 200]); assert.equal(sums.lines.reduce((n, l) => n + l.total, 0), 1800); assert.equal(sums.lines.reduce((n, l) => n + l.discount, 0), 200)
  })
})
describe('points', () => {
  it('are earned in whole points', () => { assert.deepEqual([earns(999, 1), earns(1000, 1), earns(1050, 3), earns(0, 5)], [9, 10, 31, 0]) })
  it('pay like a card: never more than the sale', () => { assert.throws(() => settle(500, { POINTS: 600 }, { rate: null, step: 1000, change: 'BOTH' })); assert.equal(settle(500, { POINTS: 200, CASH: 300 }, { rate: null, step: 1000, change: 'BOTH' }).left, 0) })
  it('go back as points, after the money, over several returns', () => {
    const moved = [{ method: 'CASH', amount: 700 }, { method: 'POINTS', amount: 300 }], opts = { rate: null, step: 1000 }, back = (value: number, m = moved) => giveBack(value, 'CASH', m, opts).map(r => [r.method, r.amount])
    assert.deepEqual(back(500), [['CASH', -500]]); assert.deepEqual(back(800), [['CASH', -700], ['POINTS', -100]]); assert.deepEqual(back(500, [...moved, { method: 'CASH', amount: -500 }]), [['CASH', -200], ['POINTS', -300]])
    assert.throws(() => giveBack(1100, 'CASH', moved, opts), key('till.err.route')); assert.throws(() => giveBack(500, 'POINTS', moved, opts), key('till.err.route')); assert.deepEqual(giveBack(300, 'POINTS', [moved[1]], opts).map(r => [r.method, r.amount]), [['POINTS', -300]])
  })
  it('their postings balance', () => { for (const points of [50, -20]) assert.ok(isBalanced(pointsPosting({ id: 'x', customer: 'C', date: '2027-01-01', points }).lines)) })
})
it('the days of a report: this month unless both are real, and never backwards', () => {
  assert.deepEqual(rangeOf({}, '2027-01-13'), { from: '2027-01-01', to: '2027-01-13' }); assert.deepEqual(rangeOf({ from: '2027-02-02', to: '2027-01-02' }, '2027-01-13'), { from: '2027-01-02', to: '2027-02-02' }); assert.deepEqual(rangeOf({ from: 'x', to: '2027-13-40' }, '2027-01-13'), { from: '2027-01-01', to: '2027-01-13' })
})
