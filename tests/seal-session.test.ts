import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { open, seal } from '@/lib/seal'
import { accessFromClaims, readClaims, signClaims } from '@/lib/session'

const KEY = 'unit-test-data-key-0123456789abcdef'
beforeEach(() => { process.env.DATA_ENCRYPTION_KEY = KEY; process.env.AUTH_SECRET = 'unit-test-auth-secret-0123456789abcdef' })
afterEach(() => { delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS })

describe('sealed values (lib/seal.ts)', () => {
  it('open only for the same owner and purpose, and not when changed', async () => {
    const sealed = await seal('company-database', 'co_a', 'postgresql://secret')
    assert.ok(!sealed.includes('secret'))
    assert.equal(await open('company-database', 'co_a', sealed), 'postgresql://secret')
    assert.equal(await open('company-database', 'co_b', sealed), null, "copied to another company's row")
    assert.equal(await open('two-step', 'co_a', sealed), null, 'used for something else')
    assert.equal(await open('company-database', 'co_a', sealed.slice(0, -4) + (sealed.endsWith('AAAA') ? 'BBBB' : 'AAAA')), null)
    assert.equal(await open('company-database', 'co_a', 'nonsense'), null)
  })
  it('still open while a key is being changed, and not once the old key is gone', async () => {
    const sealed = await seal('two-step', 'id_1', 'ABC')
    process.env.DATA_ENCRYPTION_KEY = 'a-new-data-key-0123456789-abcdefgh'
    assert.equal(await open('two-step', 'id_1', sealed), null)
    process.env.DATA_ENCRYPTION_KEY_PREVIOUS = KEY
    assert.equal(await open('two-step', 'id_1', sealed), 'ABC')
  })
  it('refuse a missing or short key', async () => {
    process.env.DATA_ENCRYPTION_KEY = ''
    await assert.rejects(seal('two-step', 'x', 'y'), /DATA_ENCRYPTION_KEY is required/)
    process.env.DATA_ENCRYPTION_KEY = 'short'
    await assert.rejects(seal('two-step', 'x', 'y'), /32 characters/)
  })
})

describe('sessions (lib/session.ts)', () => {
  it('carry the person and the company, and a ticket of one kind is never accepted as another', async () => {
    const token = await signClaims('session', 'id_1', 'co_a')
    const claims = await readClaims('session', token)
    assert.deepEqual([claims?.sub, claims?.cid], ['id_1', 'co_a'])
    for (const kind of ['two-step', 'enroll', 'choose', 'reauth'] as const) {
      assert.equal(await readClaims(kind, token), null)
      assert.equal(await readClaims('session', await signClaims(kind, 'id_1', 'co_a')), null, `${kind} is not a session`)
    }
  })
  it('are refused when signed with another secret, changed, or over', async () => {
    const token = await signClaims('session', 'id_1', 'co_a')
    const [head, , signature] = token.split('.')
    const forged = Buffer.from(JSON.stringify({ sub: 'id_1', cid: 'co_b', iss: 'erpello', aud: 'session', iat: 1, exp: 9e9 })).toString('base64url')
    assert.equal(await readClaims('session', `${head}.${forged}.${signature}`), null)
    assert.equal(await readClaims('session', await signClaims('session', 'id_1', 'co_a', Math.floor(Date.now() / 1000) - 13 * 3600)), null)
    process.env.AUTH_SECRET = 'another-auth-secret-0123456789abcdefgh'
    assert.equal(await readClaims('session', token), null)
  })
  it('without a company, or past the 12-hour shift, give access to nothing', async () => {
    const now = Math.floor(Date.now() / 1000)
    assert.equal(await accessFromClaims(null), null)
    assert.equal(await accessFromClaims({ sub: 'id_1', iat: now }), null)
    assert.equal(await accessFromClaims({ sub: 'id_1', cid: 'co_a', iat: now - 13 * 3600 }), null)
  })
})
