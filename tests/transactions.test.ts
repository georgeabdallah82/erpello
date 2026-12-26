import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TransactionUnavailableError, runInteractiveTransaction as run } from '@/lib/prisma'

// Each client here stands for one company.
const entries = new WeakMap<object, any>()
const entryOf = (client: any) => { if (!entries.has(client)) entries.set(client, { client, lock: null, unavailableUntil: 0 }); return entries.get(client) }
const runInteractiveTransaction = (client: any, fn: (tx: any) => Promise<any>, options?: any) => run(entryOf(client), fn, options)

// A stand-in for the database client's $transaction: `behave` decides what each attempt does.
function fakeClient(behave: (attempt: number, options: any, run: () => Promise<any>) => Promise<any>) {
  let attempt = 0
  const calls: any[] = []
  return {
    calls,
    async $transaction(fn: (tx: any) => Promise<any>, options: any) {
      calls.push(options)
      return behave(attempt++, options, () => fn({ isTx: true }))
    },
  }
}
const prismaError = (code: string, message = 'x') => Object.assign(new Error(message), { name: 'PrismaClientKnownRequestError', code })
const cannotStart = () => Object.assign(new Error('Transaction API error: unable to start a transaction'), { name: 'PrismaClientUnknownRequestError' })

describe('runInteractiveTransaction', () => {
  it('runs the work inside a real transaction with the longer limit', async () => {
    const client = fakeClient((_a, _o, run) => run())
    const seen: any[] = []
    const result = await runInteractiveTransaction(client, async tx => { seen.push(tx.isTx); return 'done' })
    assert.equal(result, 'done')
    assert.deepEqual(seen, [true])
    assert.equal(client.calls[0].timeout, 15_000)
  })

  it('passes errors from the work itself straight through, without running it again', async () => {
    let runs = 0
    const client = fakeClient((_a, _o, run) => run())
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++; throw new Error('Out of stock') }), /Out of stock/)
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++; throw prismaError('P2002', 'Unique constraint failed') }), /Unique constraint/)
    assert.equal(runs, 2)
  })

  it('never runs the steps outside a transaction: a timeout part-way (rolled back) answers "try again"', async () => {
    const txMarker = { isTx: true }
    const runs: string[] = []
    const client = { async $transaction(fn: (tx: any) => Promise<any>) { await fn(txMarker); throw prismaError('P2028', 'Transaction already closed') } }
    await assert.rejects(runInteractiveTransaction(client, async tx => { runs.push(tx === txMarker ? 'transaction' : 'step by step') }), (e: any) => e instanceof TransactionUnavailableError)
    assert.deepEqual(runs, ['transaction'], 'ran once, inside the transaction only')
  })

  it('a transaction that cannot start is tried again, then works', async () => {
    const client = fakeClient(async (attempt, _o, run) => { if (attempt < 2) throw cannotStart(); return run() })
    assert.equal(await runInteractiveTransaction(client, async tx => tx.isTx ? 'in a transaction' : 'outside', { timeout: 10_000 }), 'in a transaction')
    assert.equal(client.calls.length, 3)
  })

  it('when no transaction can start at all: "try again", nothing runs, and others fail at once for a few seconds', async () => {
    let runs = 0
    const client = fakeClient(async () => { throw cannotStart() })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }, { timeout: 10_000 }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(runs, 0)
    const before = client.calls.length
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(client.calls.length, before, 'not even tried during the fail-fast window')
    const other = fakeClient(async (_a, _o, run) => run())
    await runInteractiveTransaction(other, async () => { runs++ })
    assert.equal(runs, 1, 'another company is not affected')
  })

  it('a write conflict that keeps losing ends in "try again", not in a half-written result', async () => {
    let runs = 0
    const client = fakeClient(async (_a, _o, run) => { await run(); throw prismaError('P2034', 'Write conflict') })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }), (e: any) => e instanceof TransactionUnavailableError)
    assert.equal(runs, 3)
  })

  it('does not run the work again when only the commit answer was lost', async () => {
    let runs = 0
    const client = fakeClient(async (_a, _o, run) => { await run(); throw prismaError('P5006', 'Unknown server error') })
    await assert.rejects(runInteractiveTransaction(client, async () => { runs++ }), /Unknown server error/)
    assert.equal(runs, 1)
  })

  it('retries a write conflict in a new transaction', async () => {
    let runs = 0
    const client = fakeClient(async (attempt, _o, run) => { await run(); if (attempt === 0) throw prismaError('P2034', 'Write conflict'); return 'ok' })
    assert.equal(await runInteractiveTransaction(client, async () => { runs++; return 'ok' }), 'ok')
    assert.equal(runs, 2)
  })
})
