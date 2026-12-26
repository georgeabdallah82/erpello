import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { alreadyUsedTotp, base32Decode, base32Encode, hashBackupCode, matchBackupCode, matchTotp, newBackupCodes, newSecret, otpauthUri, timeStep, totpAt } from '@/lib/two-step'

describe('2-step login codes', () => {
  // RFC 6238 test secret: the ASCII "12345678901234567890".
  const rfc = base32Encode(new TextEncoder().encode('12345678901234567890'))
  it('makes the standard codes (RFC 6238 test values)', async () => {
    assert.equal(rfc, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    assert.equal(await totpAt(rfc, timeStep(59 * 1000), 8), '94287082')
    assert.equal(await totpAt(rfc, timeStep(1111111109 * 1000), 8), '07081804')
    assert.equal(await totpAt(rfc, timeStep(1234567890 * 1000), 8), '89005924')
    assert.equal(await totpAt(rfc, timeStep(2000000000 * 1000), 8), '69279037')
  })
  it('accepts the code of now or one step either side, and never one already used', async () => {
    const now = 1_800_000_000_000
    const step = timeStep(now)
    const code = await totpAt(rfc, step)
    assert.equal(await matchTotp(rfc, code, now, null), step)
    assert.equal(await matchTotp(rfc, ` ${code.slice(0, 3)} ${code.slice(3)} `, now, null), step, 'spaces are fine')
    assert.equal(await matchTotp(rfc, await totpAt(rfc, step - 1), now, null), step - 1)
    assert.equal(await matchTotp(rfc, await totpAt(rfc, step - 3), now, null), null, 'too old')
    assert.equal(await matchTotp(rfc, code, now, step), null, 'already used')
    assert.equal(await alreadyUsedTotp(rfc, code, now, step), true)
    assert.equal(await alreadyUsedTotp(rfc, code, now, step - 1), false, 'not used yet')
    assert.equal(await alreadyUsedTotp(rfc, '000000', now, step), code === '000000')
    assert.equal(await matchTotp(rfc, '12345', now, null), null)
  })
  it('makes a 160-bit key and an address authenticator apps read', () => {
    const secret = newSecret()
    assert.equal(base32Decode(secret)?.length, 20)
    assert.match(otpauthUri('Erpello', 'owner@example.com', secret), /^otpauth:\/\/totp\/Erpello:owner%40example\.com\?secret=[A-Z2-7]+&issuer=Erpello&algorithm=SHA1&digits=6&period=30$/)
  })
  it('makes backup codes that work typed in any case, each matched to its own hash', async () => {
    const codes = newBackupCodes()
    assert.equal(codes.length, 10)
    for (const c of codes) assert.match(c, /^[a-z2-9]{4}-[a-z2-9]{4}$/)
    assert.equal(new Set(codes).size, 10)
    const hashes = await Promise.all(codes.map(hashBackupCode))
    assert.equal(await matchBackupCode(codes[3].toUpperCase().replace('-', ' '), hashes), hashes[3])
    assert.equal(await matchBackupCode('aaaa-aaaa', hashes), '')
    assert.equal(await matchBackupCode('123456', hashes), '', 'a 6-digit app code is not a backup code')
  })
})
