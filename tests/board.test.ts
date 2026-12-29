import assert from 'node:assert/strict'
import { it } from 'node:test'
import { asBoard } from '@/lib/board'

it('a page by itself opens what was used last, at first the board; a link that asks for something opens the list', () => {
  assert.equal(asBoard({}, undefined), true); assert.equal(asBoard({}, 'board'), true); assert.equal(asBoard({}, 'list'), false)
  assert.equal(asBoard({ view: 'overdue' }, 'board'), false); assert.equal(asBoard({ q: '', customer: 'x' }, undefined), false); assert.equal(asBoard({ q: '' }, undefined), true)
  assert.equal(asBoard({ as: 'board' }, 'list'), true); assert.equal(asBoard({ as: 'list' }, 'board'), false)
})
