import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { withTransactionLock } from '@/lib/prisma'

// One request's transactions at a time per company and Worker isolate (lib/prisma.ts): Prisma's shared batch dispatcher would
// otherwise run one request's transaction queries in another request's context, which hangs on Workers.
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const entry = { lock: null as any }

describe('withTransactionLock', () => {
  it("runs a second request's transaction only after the first one finished", async () => {
    const a = {}, b = {}, events: string[] = []
    const first = withTransactionLock(entry, async () => { events.push('a start'); await sleep(40); events.push('a end') }, a)
    await sleep(5)
    const second = withTransactionLock(entry, async () => { events.push('b start'); events.push('b end') }, b)
    await Promise.all([first, second])
    assert.deepEqual(events, ['a start', 'a end', 'b start', 'b end'])
  })

  it('lets the same request run several at once (nested or side by side) without waiting on itself', async () => {
    const a = {}, events: string[] = []
    await withTransactionLock(entry, async () => {
      events.push('outer')
      await Promise.all([
        withTransactionLock(entry, async () => { await sleep(10); events.push('inner 1') }, a),
        withTransactionLock(entry, async () => { events.push('inner 2') }, a),
      ])
    }, a)
    assert.deepEqual(events, ['outer', 'inner 2', 'inner 1'])
  })

  it('frees the lock when the work throws', async () => {
    const a = {}, b = {}
    await assert.rejects(withTransactionLock(entry, async () => { throw new Error('boom') }, a), /boom/)
    let ran = false
    await withTransactionLock(entry, async () => { ran = true }, b)
    assert.equal(ran, true)
  })

  it('without a request (Node, scripts, tests) it does not serialise at all', async () => {
    const events: string[] = []
    await Promise.all([
      withTransactionLock(entry, async () => { await sleep(20); events.push('slow') }, null),
      withTransactionLock(entry, async () => { events.push('fast') }, null),
    ])
    assert.deepEqual(events, ['fast', 'slow'])
  })

  it('waits on a timer, never on a promise another request settles', () => {
    const src = readFileSync('lib/prisma.ts', 'utf8')
    const body = src.slice(src.indexOf('export async function withTransactionLock'), src.indexOf('export async function runInteractiveTransaction'))
    assert.match(body, /await new Promise\(resolve => setTimeout\(resolve, TX_LOCK_POLL_MS\)\)/)
    assert.match(src, /return await withTransactionLock\(entry, \(\) => entry\.client\.\$transaction\(/)
    assert.match(src, /withTransactionLock\(entry, \(\) => entry\.client\.\$transaction\(arg\.map/)
  })

  it('one company never waits for another company\'s transaction', async () => {
    const events: string[] = []
    await Promise.all([
      withTransactionLock({ lock: null }, async () => { await sleep(30); events.push('company a') }, {}),
      withTransactionLock({ lock: null }, async () => { events.push('company b') }, {}),
    ])
    assert.deepEqual(events, ['company b', 'company a'])
  })
})
