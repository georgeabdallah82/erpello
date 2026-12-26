import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { twoCompanies } from './setup'
import { control } from '@/lib/control/db'
import { countTry } from '@/lib/control/limits'
import { accessTo, companiesOf, createLink, identityByEmail, joinAsKnown, joinAsNew, readLink, resetPassword, setMemberActive, spendBackupCode, spendTwoStepCode, startTwoStep, turnOnTwoStep } from '@/lib/control/people'
import { accessFromClaims } from '@/lib/session'

// Sign-in and membership on a real control database (lib/control/people.ts).
const world = twoCompanies()
const now = () => Math.floor(Date.now() / 1000)
const join = async (company: string, userId: string, email: string) => { assert.equal(await joinAsNew(await createLink({ kind: 'join', companyId: company, userId, email }), 'hash'), true); return (await identityByEmail(email))! }

describe('join links', () => {
  it('work once, also when opened twice at the same moment', async () => {
    const token = await createLink({ kind: 'join', companyId: world.a.id, userId: 'u1', email: 'one@example.com' })
    assert.equal((await readLink(token))?.company, 'Cedar Trading')
    const done = await Promise.allSettled([joinAsNew(token, 'h1'), joinAsNew(token, 'h2')])
    assert.equal(done.filter(r => r.status === 'fulfilled' && r.value).length, 1)
    assert.equal(await readLink(token), null)
  })
  it('stop when a newer one is made, when they are too old, and when the company is suspended', async () => {
    const make = () => createLink({ kind: 'join', companyId: world.a.id, userId: 'u2', email: 'two@example.com' })
    const first = await make(), second = await make()
    assert.equal(await readLink(first), null)
    assert.ok(await readLink(second))
    await control("UPDATE access_link SET expires_at = now() - interval '1 second' WHERE user_id = 'u2'")
    assert.equal(await joinAsNew(second, 'h'), false)
    const third = await make()
    await control("UPDATE company SET status = 'suspended' WHERE id = $1", [world.a.id])
    assert.equal(await readLink(third), null)
    await control("UPDATE company SET status = 'active' WHERE id = $1", [world.a.id])
  })
  it('only their hash is stored', async () => {
    const token = await createLink({ kind: 'join', companyId: world.a.id, userId: 'u3', email: 'three@example.com' })
    assert.equal((await control('SELECT * FROM access_link WHERE token_hash = $1', [token])).length, 0)
  })
})

describe('who may open which company', () => {
  it('a session for one company is not accepted for another, nor after being turned off', async () => {
    const person = await join(world.a.id, 'u10', 'ten@example.com')
    assert.equal(await accessFromClaims({ sub: person.id, cid: world.a.id, iat: now() }), null, '2-step login is not on yet')
    await startTwoStep(person.id, 'sealed'); await turnOnTwoStep(person.id, 1, [])
    assert.equal((await accessFromClaims({ sub: person.id, cid: world.a.id, iat: now() + 1 }))?.userId, 'u10')
    assert.equal(await accessFromClaims({ sub: person.id, cid: world.b.id, iat: now() + 1 }), null, 'not their company')
    await setMemberActive(world.a.id, 'u10', false)
    assert.equal(await accessFromClaims({ sub: person.id, cid: world.a.id, iat: now() + 1 }), null)
    assert.deepEqual(await companiesOf(person.id), [])
  })
  it('one person can belong to two companies, with a different record in each', async () => {
    const person = await join(world.a.id, 'u20', 'both@example.com')
    const link = await createLink({ kind: 'join', companyId: world.b.id, userId: 'u99', email: 'both@example.com' })
    assert.equal((await readLink(link))?.known, true)
    assert.equal(await joinAsKnown(link, person.id), true)
    assert.equal((await accessTo(person.id, world.a.id))?.userId, 'u20')
    assert.equal((await accessTo(person.id, world.b.id))?.userId, 'u99')
    assert.deepEqual((await companiesOf(person.id)).map(c => c.name), ['Cedar Trading', 'Jasmine Foods'])
  })
  it('a link for one email can\'t be used by another person', async () => {
    const other = await join(world.a.id, 'u30', 'other@example.com')
    const link = await createLink({ kind: 'join', companyId: world.b.id, userId: 'u31', email: 'someone@example.com' })
    assert.equal(await joinAsKnown(link, other.id), false)
    assert.equal(await accessTo(other.id, world.b.id), null)
  })
})

describe('password reset links', () => {
  it('set the password, end older sessions, and clear 2-step login only when asked', async () => {
    const person = await join(world.a.id, 'u40', 'forty@example.com')
    await startTwoStep(person.id, 'sealed'); await turnOnTwoStep(person.id, 1, ['x'])
    const reset = (clearsTwoStep: boolean) => createLink({ kind: 'reset', companyId: world.a.id, userId: 'u40', email: person.email, identityId: person.id, clearsTwoStep })
    assert.equal(await resetPassword(await reset(false), 'new'), true)
    let after = (await identityByEmail(person.email))!
    assert.equal(after.password_hash, 'new')
    assert.ok(after.totp_enabled_at && after.sessions_revoked_at)
    assert.equal(await resetPassword(await reset(true), 'newer'), true)
    after = (await identityByEmail(person.email))!
    assert.deepEqual([after.totp_secret, after.totp_enabled_at, after.totp_backup_codes], [null, null, []])
  })
  it('one company\'s owner can\'t take over someone who also works for another company', async () => {
    const person = await join(world.a.id, 'u50', 'fifty@example.com')
    const input = { kind: 'reset' as const, companyId: world.a.id, userId: 'u50', email: person.email, identityId: person.id, clearsTwoStep: true }
    const early = await createLink(input)
    await joinAsKnown(await createLink({ kind: 'join', companyId: world.b.id, userId: 'u51', email: person.email }), person.id)
    assert.equal(await resetPassword(early, 'stolen'), false, 'a link made before they joined the other company')
    assert.equal((await identityByEmail(person.email))!.password_hash, 'hash')
    assert.equal(await resetPassword(await createLink({ ...input, byOperator: true }), 'fixed'), true, 'whoever runs Erpello still can')
  })
})

describe('codes and tries', () => {
  it('a code signs in once, however many try at the same moment', async () => {
    const person = await join(world.a.id, 'u60', 'sixty@example.com')
    await startTwoStep(person.id, 'sealed'); await turnOnTwoStep(person.id, 5, ['a', 'b'])
    assert.equal((await Promise.all(Array.from({ length: 10 }, () => spendTwoStepCode(person.id, 6)))).filter(Boolean).length, 1)
    assert.equal(await spendTwoStepCode(person.id, 5), false, 'an older one')
    assert.deepEqual((await Promise.all([spendBackupCode(person.id, 'a'), spendBackupCode(person.id, 'a')])).filter(x => x !== null), [1])
  })
  it('counts every try, 50 at once included', async () => {
    const tries = await Promise.all(Array.from({ length: 50 }, () => countTry('test:many', 8, 60_000)))
    assert.equal(tries.filter(t => t.allowed).length, 8)
    assert.ok(tries.filter(t => !t.allowed).every(t => t.retryAfterSeconds > 0))
    assert.equal((await countTry('test:other', 8, 60_000)).allowed, true)
  })
})
