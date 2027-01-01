import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { gtinCheckDigit } from '@/lib/barcode-codes'
import { gramsOf, knownRule, readRule, readScale, weigh, type ScaleRule } from '@/lib/scale-labels'
import { swap } from '@/lib/till'
import { findKept, type KeptItem } from '@/lib/till-offline'
import { UserError } from '@/lib/user-error'

const WEIGHT: ScaleRule = { starts: '21', digits: 5, skip: 0, value: 'WEIGHT' }, code = (body: string) => body + gtinCheckDigit(body)
const item = (more: object = {}) => ({ productId: 'p', variantId: null, name: 'Olives', size: null, sku: '123', measure: 'KG', pack: null, prices: [{ size: null, price: 850 }], codes: [{ code: '123', pack: null }], ...more }) as unknown as KeptItem
describe('the barcode a scale prints', () => {
  it('holds the item and the weight, or the price', () => {
    assert.deepEqual(readScale(code('210012301250'), WEIGHT), { codes: ['00123', '123'], value: 1250, kind: 'WEIGHT' })
    assert.deepEqual(readScale(code('224567901063'), { starts: '22', digits: 4, skip: 1, value: 'PRICE' }), { codes: ['4567'], value: 1063, kind: 'PRICE' })
  })
  it('is nothing else: another start, a wrong last digit, no item, no weight, no scale', () => {
    const good = code('210012301250'), wrong = good.slice(0, 12) + (Number(good[12]) + 1) % 10
    for (const bad of [code('220012301250'), wrong, code('210000001250'), code('210012300000'), '21001230125', 'olives', '']) assert.equal(readScale(bad, WEIGHT), null, bad)
    assert.equal(readScale(good, null), null)
  })
  it('a price becomes the weight that costs that much, for goods by the kilo only', () => {
    const w = { codes: ['123'], value: 1063, kind: 'PRICE' as const }; assert.equal(gramsOf(w, 850), 1251); assert.equal(gramsOf(w, 0), 0)
    assert.equal(weigh([item()], w)[0].weighed, 1251); assert.deepEqual(weigh([item({ measure: 'PIECE' })], w), [])
  })
  it('a rule that can’t be is refused, and never believed from the database', () => {
    for (const bad of [{ ...WEIGHT, starts: '31' }, { ...WEIGHT, digits: 2 }, { ...WEIGHT, digits: 6, skip: 1, starts: '210' }, { ...WEIGHT, value: 'X' }, { ...WEIGHT, skip: 2 }, 'x']) { assert.throws(() => readRule(bad), UserError); assert.equal(knownRule(bad), null) }
    assert.equal(readRule(null), null); assert.deepEqual(readRule(WEIGHT), WEIGHT)
  })
  it('without internet too; a code of the shop’s own comes first', () => {
    const scan = code('210012301250'); assert.equal(findKept([item()], scan, '', WEIGHT)[0].weighed, 1250); assert.deepEqual(findKept([item()], scan), [])
    const own = item({ name: 'Gift', productId: 'q', codes: [{ code: scan, pack: null }] }), [hit] = findKept([item(), own], scan, '', WEIGHT); assert.equal(hit.productId, 'q'); assert.equal(hit.weighed, undefined)
  })
})
describe('an exchange', () => {
  const how = { rate: 89_500, step: 1000 }, cash = [{ method: 'CASH', amount: 3000 }]
  it('pays for the new sale first, and gives back what is left', () => {
    assert.deepEqual(swap(1000, 1500, 'CASH', cash, how), { used: 1000, rows: [{ method: 'EXCHANGE', amount: -1000, lbp: null }] })
    assert.deepEqual(swap(1000, 400, 'CASH', cash, how).rows, [{ method: 'EXCHANGE', amount: -400, lbp: null }, { method: 'CASH', amount: -600, lbp: null }])
  })
  it('not of a sale paid on an account, with a gift card or points, unless that went back already', () => {
    for (const method of ['ACCOUNT', 'GIFT_CARD', 'POINTS']) { assert.throws(() => swap(100, 100, 'CASH', [...cash, { method, amount: 50 }], how), UserError); swap(100, 100, 'CASH', [...cash, { method, amount: 50 }, { method, amount: -50 }], how) }
  })
})
