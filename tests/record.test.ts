import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { stepsOf } from '@/lib/steps'

const way = [{ at: 'DRAFT', label: 'Draft' }, { at: 'OPEN', label: 'Open' }, { at: 'PART', label: 'Partly', only: true }, { at: 'DONE', label: 'Done' }]
const said = (...a: Parameters<typeof stepsOf>) => stepsOf(...a).map(s => `${s.label}:${s.state}`)
describe('the steps of a record', () => {
  it('say what is behind it, where it is and what is to come', () => {
    assert.deepEqual(said(way, 'DRAFT'), ['Draft:now', 'Open:todo', 'Done:todo']); assert.deepEqual(said(way, 'OPEN'), ['Draft:done', 'Open:now', 'Done:todo'])
    assert.deepEqual(said(way, 'PART'), ['Draft:done', 'Open:done', 'Partly:now', 'Done:todo'], 'a stop in between shows only while it is there'); assert.deepEqual(said(way, 'DONE'), ['Draft:done', 'Open:done', 'Done:done'])
  })
  it('end where the record was cancelled, and never guess', () => {
    assert.deepEqual(said(way, 'CANCELLED', { label: 'Cancelled' }), ['Draft:done', 'Cancelled:bad']); assert.deepEqual(said(way, 'CANCELLED', { label: 'Cancelled', reached: 'PART' }), ['Draft:done', 'Open:done', 'Cancelled:bad'])
    assert.throws(() => stepsOf(way, 'SOMETHING'))
  })
})
