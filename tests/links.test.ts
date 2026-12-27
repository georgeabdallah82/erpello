import assert from 'node:assert/strict'
import { it } from 'node:test'
import { readLink, signLink } from '@/lib/company/link'
import { gatewayOrderFrom, isTestMerchant, verdictOn } from '@/lib/gateway'

process.env.AUTH_SECRET = 'links-test-auth-secret-0123456789abcdef'
it('a private link opens only as it was signed', () => {
  const to = { kind: 'invoice' as const, id: 'inv1', version: 0 }, link = signLink('co_a', to)
  assert.deepEqual(readLink(link), { ...to, company: 'co_a' }); assert.match(link, /^[\w-]+$/)
  // Another company, record, kind or version: the signature of one never fits the other.
  for (const other of [signLink('co_b', to), signLink('co_a', { ...to, id: 'inv2' }), signLink('co_a', { ...to, kind: 'quote' }), signLink('co_a', { ...to, version: 1 })]) { assert.notEqual(other, link); assert.equal(readLink(other.slice(0, -32) + link.slice(-32)), null) }
  for (const bad of ['', null, undefined, 7, 'x', link.slice(1), link.slice(0, -1), `${link}a`, link.slice(0, -1) + (link.endsWith('A') ? 'B' : 'A'), `${link}.`, 'a'.repeat(500)]) assert.equal(readLink(bad), null)
  process.env.AUTH_SECRET = 'another-server-auth-secret-0123456789abcd'; assert.equal(readLink(link), null)
  process.env.AUTH_SECRET = ''; assert.throws(() => signLink('co_a', to)); assert.throws(() => readLink(link))
})
it('a card payment counts only when the bank took exactly that amount', () => {
  const want = { amount: 12_345, currency: 'USD' }, say = (o: object) => verdictOn(gatewayOrderFrom({ currency: 'USD', amount: 123.45, ...o }), want).status
  assert.equal(say({ status: 'CAPTURED', totalCapturedAmount: 123.45 }), 'paid'); assert.equal(verdictOn(gatewayOrderFrom({ order: { status: 'captured', amount: '123.45', currency: 'usd' } }), want).status, 'paid')
  for (const o of [{ totalCapturedAmount: 123.44 }, { totalCapturedAmount: 12_345 }, { totalCapturedAmount: 123.45, currency: 'LBP' }, { totalCapturedAmount: 123.45, amount: 200 }, { amount: null, totalCapturedAmount: null }]) assert.equal(say({ status: 'CAPTURED', ...o }), 'review')
  for (const status of ['AUTHORIZED', 'PARTIALLY_CAPTURED', 'DISPUTED']) assert.equal(say({ status, totalAuthorizedAmount: 123.45 }), 'review')
  for (const status of ['FAILED', 'CANCELLED', 'AUTHENTICATION_UNSUCCESSFUL']) assert.equal(say({ status }), 'failed')
  for (const status of ['', 'AUTHENTICATION_INITIATED', 'SOMETHING_NEW']) assert.equal(say({ status }), 'pending')
  assert.ok(isTestMerchant('TEST123') && !isTestMerchant('ERPELLO1'))
})
