import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { centsTyped, countTyped, pressKey, priceAfter, type Key } from '@/lib/till-pad'

const typed = (keys: string, decimals: number) => [...keys].reduce((text, k) => pressKey(text, (k === '<' ? 'back' : k) as Key, decimals), '')
describe('the till’s number keys', () => {
  it('type a number a key at a time', () => {
    assert.equal(typed('12', 0), '12'); assert.equal(typed('1.5', 0), '15', 'pieces have no point')
    assert.equal(typed('1.2509', 3), '1.250'); assert.equal(typed('.5', 2), '0.5'); assert.equal(typed('1..5', 2), '1.5')
    assert.equal(typed('007', 0), '7'); assert.equal(typed('12<<<', 0), ''); assert.equal(typed('1234567890123', 0), '123456789')
  })
  it('become cents, pieces, packs and grams', () => {
    assert.equal(centsTyped('19.99'), 1999); assert.equal(centsTyped('1.'), 100); assert.equal(centsTyped(''), 0)
    assert.equal(countTyped('3', 1, null), 3); assert.equal(countTyped('3', 1, 12), 36); assert.equal(countTyped('1.255', 1000, null), 1255)
    assert.equal(countTyped('0', 1, null), null); assert.equal(countTyped('', 1, null), null)
  })
  it('take a percentage off the listed price, to the cent', () => {
    assert.equal(priceAfter(1450, 10), 1305); assert.equal(priceAfter(333, 50), 167); assert.equal(priceAfter(500, 100), 0); assert.equal(priceAfter(500, 0), null); assert.equal(priceAfter(500, 250), 0)
  })
})
