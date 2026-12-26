import { neon } from '@neondatabase/serverless'
import pg from 'pg'
import { onRequestEnd, onWorkers, requestContext } from '@/lib/request-context'
import { DatabaseTimeoutError } from '@/lib/db-timeout'

// The control database (control/migrations): companies, sign-in and who belongs where. A handful of small tables, so it
// is plain SQL with parameters rather than a second Prisma client in the Worker's memory. Every write that must be all
// or nothing is ONE statement (WITH ...), so no transaction is held open.
const TIMEOUT_MS = 8_000
let pool: pg.Pool | null = null

export function controlUrl() {
  const url = process.env.CONTROL_DATABASE_URL || ''
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('CONTROL_DATABASE_URL must be a PostgreSQL address')
  return url
}
export const isNeon = (url: string) => { try { return new URL(url).hostname.endsWith('.neon.tech') } catch { return false } }

// A Worker may not use a connection another request opened, so each request has its own small pool, closed when it ends.
// (A connection per statement was tried: under load, opening and closing that many made requests hang.)
const requestPools: WeakMap<object, pg.Pool> = ((globalThis as any)[Symbol.for('erpello.controlPools')] ??= new WeakMap())
function requestPool(url: string): pg.Pool {
  const ctx = requestContext()
  if (!ctx) throw new Error('The control database was used outside a request')
  let mine = requestPools.get(ctx)
  if (!mine) {
    const opened = (mine = new pg.Pool({ connectionString: url, max: 2 }))
    // The Workers socket reports its own closing as an error; only one that fails earlier matters.
    opened.on('error', error => { if (!opened.ending) console.error('[control] an idle connection failed', error.message) })
    requestPools.set(ctx, opened)
    onRequestEnd(ctx, () => { requestPools.delete(ctx); return opened.end() })
  }
  return mine
}

async function run(sql: string, params: unknown[]): Promise<any[]> {
  const url = controlUrl()
  if (isNeon(url)) return await neon(url).query(sql, params) as any[]
  if (onWorkers) return (await requestPool(url).query(sql, params)).rows
  pool ??= new pg.Pool({ connectionString: url, max: 5, allowExitOnIdle: true, idleTimeoutMillis: 500 })
  return (await pool.query(sql, params)).rows
}

export async function control<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DatabaseTimeoutError(TIMEOUT_MS)), TIMEOUT_MS) })
  return Promise.race([run(sql, params), limit]).finally(() => clearTimeout(timer)) as Promise<T[]>
}
export async function closeControl() { const p = pool; pool = null; await p?.end() }
