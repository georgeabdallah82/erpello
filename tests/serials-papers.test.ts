import assert from 'node:assert/strict'
import { it } from 'node:test'
import { FIXED_PREFIXES, PAPERS, PREFIX, cleanPrefix, numberOf, readsWell } from '@/lib/papers'
import { readSerials, splitSerials } from '@/lib/serials'
import { UserError } from '@/lib/user-error'

const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
it('serial numbers: capitals, no stray spaces, a pasted list in one go', () => {
  assert.deepEqual(splitSerials(' ab 1\r\nAB  1\n\ncd2;ef3, gh4\t'), ['AB 1', 'CD2', 'EF3', 'GH4'])
  assert.deepEqual(readSerials(undefined), []); assert.deepEqual(readSerials([' x1 ', '', 'Y2']), ['X1', 'Y2'])
  assert.throws(() => readSerials(['a', 'A ']), key('serials.err.twice')); assert.throws(() => readSerials(['a'.repeat(61)]), key('serials.err.long')); assert.throws(() => readSerials('a'), key('error.invalid')); assert.throws(() => readSerials(Array(1001).fill('a')), key('error.invalid'))
})
it('document numbers: what they may start with', () => {
  assert.equal(cleanPrefix(' inv-26- '), 'INV-26'); for (const ok of ['A', 'INV', 'INV-26', '2026']) assert.ok(PREFIX.test(ok), ok); for (const no of ['', '-A', 'A--B', 'A B', 'A/B', 'ABCDEFGHIJK']) assert.ok(!PREFIX.test(no), no)
  assert.equal(numberOf('INV', 7), 'INV-00007'); const all = [...PAPERS.map(p => p.prefix), ...FIXED_PREFIXES]; assert.equal(new Set(all).size, all.length)
})
it('a colour is one that can be read on white', () => {
  for (const ok of ['#000000', '#1f5fbf', '#b83c08']) assert.ok(readsWell(ok), ok); for (const no of ['#ff6a2b', '#ffffff', '#5b9df5', 'black', '#000', '#00000g', '#000000;x']) assert.ok(!readsWell(no), no)
})
