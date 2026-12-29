import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanCard, cleanCode, newCardCode, showCard } from '@/lib/codes'
import { giftCardPosting, isBalanced } from '@/lib/accounting'
import { messagesFor, translator } from '@/lib/i18n'
import { giveBack, priceSale, settle, type SaleLine } from '@/lib/till'
import { CHECKS, findKept, lateNumber, readChecks, type KeptItem } from '@/lib/till-offline'
import { writeSlip, type SlipCompany } from '@/lib/till-slip'

const line = (unitPrice: number, quantity = 1): SaleLine => ({ quantity, unitPrice, listPrice: unitPrice, pack: null, measure: 'PIECE', vatBps: 0 })
describe('codes', () => {
  it('a new card code is long, never the same, and reads the same however it is typed', () => {
    const all = new Set(Array.from({ length: 500 }, newCardCode)); assert.equal(all.size, 500); for (const c of all) { assert.match(c, /^[A-HJKMNP-Z2-9]{16}$/); assert.equal(cleanCard(showCard(c).toLowerCase()), c) }
    assert.equal(cleanCode('  summer 10 '), 'SUMMER10')
  })
  it('a discount code counts from its smallest sale up', () => { const off = { percent: 10, min: 2000 }; assert.equal(priceSale([line(1999)], off, true).total, 1999); assert.equal(priceSale([line(2000)], off, true).total, 1800) })
})
describe('paying with a gift card', () => {
  it('is never too much, and leaves the rest to pay', () => { const at = { rate: null, step: 1000, change: 'USD' as const }; assert.equal(settle(1000, { GIFT_CARD: 400 }, at).left, 600); assert.throws(() => settle(1000, { GIFT_CARD: 1001 }, at)); assert.deepEqual(settle(1000, { GIFT_CARD: 400, CASH: 1000 }, at).change, { usd: 400, lbp: 0 }) })
  it('money it paid goes back on the card, never out as cash', () => {
    const moved = [{ method: 'GIFT_CARD', amount: 700 }, { method: 'CASH', amount: 500 }, { method: 'CASH', amount: -200 }], at = { rate: null, step: 1000 }
    assert.deepEqual(giveBack(1000, 'CASH', moved, at).map(r => [r.method, r.amount]), [['CASH', -300], ['GIFT_CARD', -700]]); assert.deepEqual(giveBack(200, 'GIFT_CARD', moved, at).map(r => [r.method, r.amount]), [['GIFT_CARD', -200]]); assert.throws(() => giveBack(800, 'GIFT_CARD', moved, at))
  })
  it('its postings balance', () => { for (const [type, amount, method] of [['SOLD', 500, 'CASH_LBP'], ['GIVEN', 500, null], ['CLOSED', -200, null]] as const) assert.ok(isBalanced(giftCardPosting({ id: 'x', type, last4: 'ABCD', date: '2027-01-01', amount, method }).lines)) })
})
describe('the till without internet', () => {
  const item = (name: string, codes: KeptItem['codes'], categories: string[] = []) => ({ productId: name, variantId: null, name, sku: name, categories, codes } as unknown as KeptItem), list = [item('Red tea', [{ code: '111', pack: null }, { code: 'BOX', pack: { name: 'Box', size: 6 } }], ['hot']), item('Tea pot 111', [{ code: 'POT', pack: null }])]
  it('a whole code finds one item and its pack; words find names', () => { assert.deepEqual(findKept(list, '111').map(i => i.name), ['Red tea']); assert.equal(findKept(list, 'box')[0].pack?.size, 6); assert.equal(findKept(list, 'TEA').length, 2); assert.equal(findKept(list, 't').length, 0); assert.deepEqual(findKept(list, '', 'hot').map(i => i.name), ['Red tea']) })
  it('what is written on its receipt adds up, in both languages', () => {
    const company = { name: 'Shop', nameAr: null, legalName: null, address: null, addressAr: null, phone: null, vatNumber: null, logoFile: null, receiptNote: 'Bye', timeZone: 'Asia/Beirut' } satisfies SlipCompany
    for (const locale of ['en', 'ar'] as const) { const t = translator(messagesFor(locale)), slip = writeSlip({ t, locale }, company, { number: lateNumber('00000000-0000-4000-8000-0000000abcde'), at: new Date(0), facts: [], lines: [{ name: 'A', quantity: 2, measure: 'PIECE', packName: null, packSize: null, unitPrice: 500, totalPrice: 900, discount: 100, vatBps: 0, vatAmount: 0 }], discount: 100, code: null, total: 900, vat: 0, included: true, rate: 89_500, paid: [{ method: 'CASH', amount: 1000, lbp: null }, { method: 'CASH_LBP', amount: -100, lbp: -89_000 }], note: t('till.kept.slip') }); assert.equal(slip.number, 'OFF-0ABCDE'); assert.equal(slip.title, t('till.slip')); assert.match(slip.lines[0].total, /10\.00/); assert.equal(slip.paid.length, 2); assert.equal(slip.note, `${t('till.kept.slip')}\nBye`) }
  })
  it('only known checks are shown, and each has its text', () => { assert.deepEqual(readChecks([{ what: 'price', vars: {} }, { what: 'x', vars: {} }, null]).map(c => c.what), ['price']); assert.deepEqual(readChecks('no'), []); const t = translator(messagesFor('ar')); for (const c of CHECKS) assert.match(t(`till.check.${c}`), /[\u0600-\u06ff]/) })
})
