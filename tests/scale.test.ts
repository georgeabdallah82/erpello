import assert from 'node:assert/strict'
import { it } from 'node:test'
import { niceTop } from '@/lib/scale'

it('the top of the scale is round, never below the highest figure, and its quarters are whole dollars', () => {
  assert.deepEqual([0, 400, 401, 57_600, 80_000, 80_001, 9_999_999].map(niceTop), [400, 400, 800, 80_000, 80_000, 100_000, 10_000_000])
  for (const n of [1, 999, 12_345, 1e9]) assert.ok(niceTop(n) >= n && niceTop(n) % 400 === 0)
})
