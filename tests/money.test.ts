import assert from 'node:assert/strict'
import { it } from 'node:test'
import { formatMoney } from '@/lib/money'

it('money reads the same in both languages, and keeps its order inside Arabic text', () => {
  assert.equal(formatMoney(1250, 'en'), '$12.50')
  assert.equal(formatMoney(123456789, 'ar'), '\u2066$1,234,567.89\u2069')
})
