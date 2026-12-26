import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { hashPassword, verifyPassword } from '@/lib/password'
import { passwordProblem } from '@/lib/password-policy'

describe('new passwords', () => {
  it('need 12 characters, and nobody more than 128', () => {
    assert.equal(passwordProblem('Cedar-tree8'), 'password.short')
    assert.equal(passwordProblem('Cedar-tree-81x'), null)
    assert.equal(passwordProblem('x'.repeat(60) + 'Y'.repeat(69)), 'password.long')
  })
  it('refuses common passwords, also with capitals or digits at the end, one character repeated and runs', () => {
    for (const p of ['Password1234', 'PASSWORD12345!', 'qwertyuiop12', '1234567890123']) assert.ok(passwordProblem(p), p)
    assert.equal(passwordProblem('aaaaaaaaaaaaa'), 'password.simple')
    assert.equal(passwordProblem('abcdefghijklm'), 'password.simple')
  })
  it('refuses the email\'s own name', () => {
    assert.equal(passwordProblem('georgia-2026-x', 'georgia@example.com'), 'password.email')
    assert.equal(passwordProblem('blue-olive-tree', 'sam@example.com'), null, 'short email names are not checked')
  })
  it('every place that sets a password uses it', () => {
    for (const f of ['app/api/admin/join/route.ts', 'app/api/admin/password/route.ts']) assert.match(readFileSync(f, 'utf8'), /passwordProblem\(/, f)
  })
})

describe('stored passwords', () => {
  it('open with the right password only, and two people with the same one have different hashes', async () => {
    const [a, b] = await Promise.all([hashPassword('blue-olive-tree'), hashPassword('blue-olive-tree')])
    assert.notEqual(a, b)
    assert.ok(!a.includes('blue-olive-tree'))
    assert.equal(await verifyPassword('blue-olive-tree', a), true)
    assert.equal(await verifyPassword('blue-olive-treE', a), false)
    assert.equal(await verifyPassword('anything', undefined), false, 'no such person')
    assert.equal(await verifyPassword('anything', 'broken'), false)
  })
})
