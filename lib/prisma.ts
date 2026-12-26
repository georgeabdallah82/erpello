import { PrismaClient } from '@prisma/client'
import { PrismaNeon, PrismaNeonHTTP } from '@prisma/adapter-neon'
import { PrismaPg } from '@prisma/adapter-pg'
import type { SqlDriverAdapter, SqlDriverAdapterFactory, SqlQuery, Transaction } from '@prisma/driver-adapter-utils'
import type { Company } from '@/lib/control/companies'
import { currentCompany, scopedCompany } from '@/lib/company/current'
import { DatabaseTimeoutError } from '@/lib/db-timeout'
import { dbStatsFor, queryEnded, queryStarted, type DbRequestStats } from '@/lib/db-request-stats'
import { onRequestEnd, onWorkers, requestContext } from '@/lib/request-context'

// `db`: the current company's own database. Which company is decided by lib/company/current.ts and nowhere else, so
// `db.order.findMany()` reads like any Prisma call and can only reach the company the running code works for.
// There is no fallback of any kind: without a company or a database, a query fails.
//
// What the Workers runtime forces (tried in a Worker with 30 companies, docs/decisions/001-tenancy.md):
// - Memory. Each Prisma client keeps a query compiler whose WebAssembly memory never shrinks. So there is one client per
//   company per isolate, at most MAX_CLIENTS are kept, and an idle one is $disconnect()ed when it makes room: dropping
//   it without that leaks its memory. A client in use is never closed.
// - Connections. A Worker may not use a connection opened by another request. A company's client therefore sends every
//   query through the current request's own connections to THAT company, closed when the request ends (worker.ts).
//   Neon: single queries over HTTP, transactions over a WebSocket pool. Any other PostgreSQL: a node-postgres pool.
// - Batching. Prisma batches findUnique calls made in the same tick, which would run one request's lookup inside
//   another request; unique lookups are sent as findFirst instead.
const MAX_CLIENTS = 6

type Connections = { http?: Promise<SqlDriverAdapter>; pool?: Promise<SqlDriverAdapter> }
type TxLock = { owner: object; holders: number; since: number }
// Everything kept for one company. Nothing here is shared between companies: not the client, the connections, the
// transaction queue or the memory of a failed start, so one company's trouble never slows or stops another.
type Entry = { company: string; url: string; client: PrismaClient; busy: number; processConnections: Connections; lock: TxLock | null; unavailableUntil: number }
const g = globalThis as any
const entries: Map<string, Entry> = (g[Symbol.for('erpello.companyClients')] ??= new Map())
const requestConnections: WeakMap<object, Map<Entry, Connections>> = (g[Symbol.for('erpello.requestConnections')] ??= new WeakMap())
const isNeon = (url: string) => { try { return new URL(url).hostname.endsWith('.neon.tech') } catch { return false } }

function connectionsFor(entry: Entry): Connections {
  if (!onWorkers) return entry.processConnections
  const ctx = requestContext()
  if (!ctx) throw new Error('The database was used outside a request')
  let mine = requestConnections.get(ctx)
  if (!mine) {
    const opened: Map<Entry, Connections> = (mine = new Map())
    requestConnections.set(ctx, opened)
    onRequestEnd(ctx, async () => {
      requestConnections.delete(ctx)
      await Promise.allSettled([...opened.values()].map(c => c.pool?.then(pool => pool.dispose())))
    })
  }
  let connections = mine.get(entry)
  if (!connections) mine.set(entry, (connections = {}))
  return connections
}
function poolConnection(entry: Entry): Promise<SqlDriverAdapter> {
  const connections = connectionsFor(entry)
  // A request rarely needs more than a few connections at once; the default of 10 can run a database out of them.
  return (connections.pool ??= (isNeon(entry.url) ? new PrismaNeon({ connectionString: entry.url, max: 3 }) : new PrismaPg({ connectionString: entry.url, max: 3 })).connect())
}
function queryConnection(entry: Entry): Promise<SqlDriverAdapter> {
  if (!isNeon(entry.url)) return poolConnection(entry)
  return (connectionsFor(entry).http ??= new PrismaNeonHTTP(entry.url, {}).connect())
}

// ---- Time limits ------------------------------------------------------------------------------
// A database call that never answers (a stalled connection to Neon) used to hold the request until the
// visitor gave up, and the production watch reported it as hung (20 seconds). Single queries now have a
// time limit. A plain read (a SELECT that locks nothing) that runs out is tried once more on a fresh
// connection, so a short stall heals itself well inside the 20 seconds; anything that may write (INSERT,
// UPDATE, DELETE, also when Prisma reads the row back with RETURNING) is never repeated, since the first
// attempt may already have landed, and fails with a clear error instead. Transactions keep Prisma's own
// limits (maxWait, timeout).
export const READ_TIMEOUT_MS = 8_000
export const WRITE_TIMEOUT_MS = 15_000
export function withTimeLimit<T>(work: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DatabaseTimeoutError(ms)), ms) })
  return Promise.race([Promise.resolve().then(work), limit]).finally(() => clearTimeout(timer))
}
export const isPlainRead = (sql: string) => /^\s*select\b/i.test(sql) && !/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(sql)
const processStats: DbRequestStats = { queries: 0, ms: 0, retries: 0, timeouts: 0, inFlight: 0 }
function requestStats(): DbRequestStats { const ctx = requestContext(); return ctx ? dbStatsFor(ctx) : processStats }
export async function timedQuery<T>(sql: string, run: () => Promise<T>, onRetry: () => void = () => {}, stats: DbRequestStats = requestStats()): Promise<T> {
  const read = isPlainRead(sql)
  stats.queries++
  queryStarted(stats)
  try {
    return await withTimeLimit(run, read ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)
  } catch (error) {
    if (!(error instanceof DatabaseTimeoutError)) throw error
    if (!read) { stats.timeouts++; throw error }
    console.warn('[db] a read got no answer in time; trying once more on a new connection')
    stats.retries++
    onRetry()
    try {
      return await withTimeLimit(run, READ_TIMEOUT_MS)
    } catch (again) {
      if (again instanceof DatabaseTimeoutError) stats.timeouts++
      throw again
    }
  } finally {
    queryEnded(stats)
  }
}

// Postgres text cannot hold the NUL character (U+0000): a query with one in any value fails with
// "invalid byte sequence for encoding UTF8: 0x00" (22021), and so does the request. People never type
// it; it comes from broken or hostile requests. So it is dropped from every text
// value on its way to the database, in single queries and inside transactions alike.
const hasNul = (value: unknown): boolean => typeof value === 'string' ? value.includes('\u0000') : Array.isArray(value) && value.some(hasNul)
const dropNul = (value: unknown): unknown => typeof value === 'string' ? value.replace(/\u0000/g, '') : Array.isArray(value) ? value.map(dropNul) : value
export function withoutNul<Q extends SqlQuery>(query: Q): Q {
  return query.args.some(hasNul) ? { ...query, args: query.args.map(dropNul) } : query
}
// A transaction whose queries go through withoutNul; everything else is the transaction's own.
export function nulFreeTransaction(tx: Transaction): Transaction {
  return new Proxy(tx, {
    get(target, prop) {
      if (prop === 'queryRaw') return (query: SqlQuery) => target.queryRaw(withoutNul(query))
      if (prop === 'executeRaw') return (query: SqlQuery) => target.executeRaw(withoutNul(query))
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function adapterFor(entry: Entry): SqlDriverAdapterFactory {
  const neon = isNeon(entry.url)
  // A read that stalled is tried again on a new connection.
  const onRetry = () => { if (neon) connectionsFor(entry).http = undefined }
  const adapter: SqlDriverAdapter = {
    provider: 'postgres',
    adapterName: neon ? '@prisma/adapter-neon' : '@prisma/adapter-pg',
    queryRaw: async query => { const q = withoutNul(query); return timedQuery(q.sql, async () => (await queryConnection(entry)).queryRaw(q), onRetry) },
    executeRaw: async query => { const q = withoutNul(query); return timedQuery(q.sql, async () => (await queryConnection(entry)).executeRaw(q), onRetry) },
    executeScript: async script => (await poolConnection(entry)).executeScript(script),
    startTransaction: async isolationLevel => nulFreeTransaction(await (await poolConnection(entry)).startTransaction(isolationLevel)),
    ...(neon ? {} : { getConnectionInfo: () => ({ supportsRelationJoins: true }) }),
    dispose: async () => {},
  }
  return { provider: 'postgres', adapterName: adapter.adapterName, connect: async () => adapter }
}

function entryFor(company: Company): Entry {
  const found = entries.get(company.id)
  // A company moved to a new database address gets a new client.
  if (found && found.url === company.databaseUrl) { entries.delete(company.id); entries.set(company.id, found); return found }
  if (found) retire(company.id, found)
  if (onWorkers) for (const [id, old] of entries) { if (entries.size < MAX_CLIENTS) break; if (!old.busy) retire(id, old) }
  const entry: Entry = { company: company.id, url: company.databaseUrl, client: null as unknown as PrismaClient, busy: 0, processConnections: {}, lock: null, unavailableUntil: 0 }
  entry.client = new PrismaClient({ adapter: adapterFor(entry) })
  entries.set(company.id, entry)
  return entry
}
function retire(id: string, entry: Entry) {
  entries.delete(id)
  const close = async () => {
    // Busy only when the address changed under a running request: wait for it, then free the memory.
    for (let i = 0; entry.busy && i < 200; i++) await new Promise(resolve => setTimeout(resolve, 100))
    await entry.client.$disconnect()
    await entry.processConnections.pool?.then(pool => pool.dispose())
  }
  const closing = close().catch(error => console.error('[db] a client did not close', error))
  const ctx = requestContext() as { waitUntil?: (p: Promise<unknown>) => void } | null
  ctx?.waitUntil?.(closing)
}

export const databaseClientStats = () => ({ clients: entries.size, busy: [...entries.values()].filter(e => e.busy).length })
// For scripts and tests: closes every connection this process holds.
export async function closeDatabases() {
  const all = [...entries.values()]; entries.clear()
  await Promise.allSettled(all.map(async e => { await e.client.$disconnect(); await e.processConnections.pool?.then(p => p.dispose()) }))
}

// A findUnique `where` as the same filter for findFirst, or null when it can't be one: a key left
// undefined or null (findUnique rejects that, findFirst would match any row) or nothing to filter
// on. Compound keys ({ userId_productId: { userId, productId } }) become their fields.
export function uniqueWhereAsFilter(where: unknown): Record<string, unknown> | null {
  if (!isPlainObject(where)) return null
  const filter: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined || value === null) return null
    const parts = key.split('_')
    if (parts.length > 1 && isPlainObject(value) && Object.keys(value).length === parts.length && parts.every(part => part in value)) {
      for (const part of parts) {
        const fieldValue = (value as Record<string, unknown>)[part]
        if (fieldValue === undefined || fieldValue === null) return null
        filter[part] = fieldValue
      }
    } else {
      filter[key] = value
    }
  }
  return Object.keys(filter).length ? filter : null
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
// ---- All-or-nothing writes ($transaction) ----
// `db.$transaction(async tx => ...)` is ALWAYS one real database transaction: if anything inside throws, nothing is kept.
//   - one that could not start, or lost a write conflict, was rolled back: tried again, at most TX_ATTEMPTS times;
//   - one that timed out part-way was rolled back, but is not run again (it would likely time out again);
//   - one whose commit answer was lost may have been saved: never run again (the error reaches the caller);
//   - when it still cannot run, TransactionUnavailableError ("please try again", HTTP 503). Nothing was kept.
// After every attempt failed to start, that company's others fail at once for TX_FAIL_FAST_MS instead of queueing up.
const TX_OPTIONS = { maxWait: 5_000, timeout: 15_000 }
const TX_ATTEMPTS = 3
const TX_RETRY_DELAY_MS = [0, 60, 250]
const TX_FAIL_FAST_MS = 5_000

const errorCode = (error: unknown) => (error && typeof error === 'object' && 'code' in error ? String((error as any).code) : '')
// Failures of the transaction machinery itself (timed out, closed, couldn't start, the proxy
// refused it), as opposed to errors thrown by the work inside it (bad input, out of stock, a
// unique-constraint clash), which must reach the caller unchanged.
function isTransactionInfrastructureError(error: unknown) {
  const code = errorCode(error)
  if (code === 'P2028' || code === 'P2031' || /^P[56]\d{3}$/.test(code)) return true
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : ''
  // Not a query written wrong: its message quotes the code around it, which often says "$transaction".
  return name.startsWith('PrismaClient') && name !== 'PrismaClientValidationError' && !code && /transaction/i.test(message)
}

// Thrown when a transaction that must not run one step at a time (requireTransaction) cannot run.
// Nothing it did was kept, so the person can be asked to try again.
export class TransactionUnavailableError extends Error {
  constructor() {
    super('The save could not be completed safely. Please try again in a moment.')
    this.name = 'TransactionUnavailableError'
  }
}

// ---- One request's transactions at a time, per company and Worker isolate ----
// Inside a transaction Prisma queues queries on one dispatcher per client. When two requests' transactions queue in the
// same tick, one request's query runs from the other's context, and Workers never deliver that answer: the request
// hangs. Reproduced in a Worker while planning this (76 of 100 requests hung without the lock, none of 600 with it).
// Others wait on a timer, never on a promise another request settles. A holder that dies frees the lock after
// TX_LOCK_STALE_MS, longer than any transaction may run. The lock is per company, so companies never wait for each other.
const TX_LOCK_STALE_MS = 20_000
const TX_LOCK_POLL_MS = 5
export async function withTransactionLock<T>(entry: { lock: TxLock | null }, work: () => Promise<T>, owner: object | null = requestContext()): Promise<T> {
  if (!owner) return work()
  for (;;) {
    const held = entry.lock
    if (!held || held.owner === owner || Date.now() - held.since > TX_LOCK_STALE_MS) break
    await new Promise(resolve => setTimeout(resolve, TX_LOCK_POLL_MS))
  }
  // No await between the check above and taking the lock: nothing else runs in between.
  if (!entry.lock || entry.lock.owner !== owner) entry.lock = { owner, holders: 0, since: Date.now() }
  const mine = entry.lock
  mine.holders++
  mine.since = Date.now()
  try { return await work() } finally {
    mine.holders--
    if (mine.holders <= 0 && entry.lock === mine) entry.lock = null
  }
}

export async function runInteractiveTransaction(entry: { client: any; lock: TxLock | null; unavailableUntil: number }, fn: (tx: any) => Promise<any>, options?: any): Promise<any> {
  // requireTransaction is accepted because moved code passes it; every transaction behaves that way.
  const { requireTransaction: _required, ...prismaOptions } = options || {}
  if (Date.now() < entry.unavailableUntil) throw new TransactionUnavailableError()
  let lastError: unknown = null
  let startFailures = 0
  for (let attempt = 0; attempt < TX_ATTEMPTS; attempt++) {
    const delay = TX_RETRY_DELAY_MS[attempt] ?? 250
    if (delay) await new Promise(resolve => setTimeout(resolve, delay + Math.floor(Math.random() * delay)))
    let started = false
    let finished = false
    try {
      return await withTransactionLock(entry, () => entry.client.$transaction(async (tx: any) => {
        started = true
        const result = await fn(tx)
        finished = true
        return result
      }, { ...TX_OPTIONS, ...prismaOptions }))
    } catch (error) {
      lastError = error
      // Two transactions touched the same record: the loser was rolled back, so it may run again.
      if (errorCode(error) === 'P2034') continue
      if (!isTransactionInfrastructureError(error)) throw error
      // The work completed but the commit's answer was lost: it may have been saved, so it must not run again.
      if (finished && errorCode(error) !== 'P2028') throw error
      if (!started) { startFailures++; continue }
      break
    }
  }
  if (startFailures >= TX_ATTEMPTS) entry.unavailableUntil = Date.now() + TX_FAIL_FAST_MS
  console.error('[db] a transaction could not run; nothing it did was saved', errorCode(lastError) || (lastError as Error)?.message)
  throw new TransactionUnavailableError()
}

// ---- The exported `db` ----
// Like Prisma's own promises, a query starts when it is awaited. The company is fixed when the query is WRITTEN if the
// code runs inside runAsCompany, so awaiting it later somewhere else can't move it to another company.
const OPERATION = Symbol('erpello.operation')
type Operation = Promise<any> & { [OPERATION]: (client: any) => any }

async function withEntry<T>(captured: Company | null, work: (entry: Entry) => Promise<T>): Promise<T> {
  const entry = entryFor(await currentCompany(captured))
  entry.busy++
  try { return await work(entry) } finally {
    entry.busy--
    // More companies than MAX_CLIENTS were busy at once: shrink back as soon as they finish.
    if (onWorkers && !entry.busy && entries.size > MAX_CLIENTS && entries.get(entry.company) === entry) retire(entry.company, entry)
  }
}
function operation(build: (client: any) => any): Operation {
  const captured = scopedCompany()
  let running: Promise<any> | null = null
  const run = () => (running ??= withEntry(captured, async entry => await build(entry.client)))
  return {
    [OPERATION]: build,
    [Symbol.toStringTag]: 'PrismaPromise',
    // oxlint-disable-next-line unicorn/no-thenable -- a query runs when it is awaited, like Prisma's own
    then: (ok: any, bad: any) => run().then(ok, bad),
    catch: (bad: any) => run().catch(bad),
    finally: (done: any) => run().finally(done),
  } as unknown as Operation
}

const UNIQUE_AS_FIRST: Record<string, string> = { findUnique: 'findFirst', findUniqueOrThrow: 'findFirstOrThrow' }
const models = new Map<string, any>()
function model(name: string) {
  let proxied = models.get(name)
  if (!proxied) models.set(name, proxied = new Proxy({}, {
    get(_target, method: string | symbol) {
      if (typeof method !== 'string') return undefined
      return (args: any) => operation(client => {
        const asFirst = UNIQUE_AS_FIRST[method]
        const filter = asFirst ? uniqueWhereAsFilter(args?.where) : null
        return filter ? client[name][asFirst]({ ...args, where: filter }) : client[name][method](args)
      })
    },
  }))
  return proxied
}

export const db = new Proxy({}, {
  get(_target, prop: string | symbol) {
    if (typeof prop !== 'string' || prop === 'then') return undefined
    if (prop === '$transaction') return (arg: any, options?: any) => withEntry(scopedCompany(), entry => typeof arg === 'function'
      ? runInteractiveTransaction(entry, arg, options)
      : withTransactionLock(entry, () => entry.client.$transaction(arg.map((op: Operation) => {
          if (!op?.[OPERATION]) throw new Error('$transaction takes queries made with db')
          return op[OPERATION](entry.client)
        }), options)))
    if (/^\$(queryRaw|executeRaw)(Unsafe)?$/.test(prop)) return (...args: any[]) => operation(client => client[prop](...args))
    if (prop.startsWith('$')) throw new Error(`db.${prop} is not available`)
    return model(prop)
  },
}) as PrismaClient
export const prisma = db
export default db
