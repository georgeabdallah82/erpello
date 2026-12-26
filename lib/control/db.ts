import { neon } from '@neondatabase/serverless'
import pg from 'pg'
import { onWorkers } from '@/lib/request-context'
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
const isNeon = (url: string) => { try { return new URL(url).hostname.endsWith('.neon.tech') } catch { return false } }

async function run(sql: string, params: unknown[]): Promise<any[]> {
  const url = controlUrl()
  if (isNeon(url)) return await neon(url).query(sql, params) as any[]
  if (onWorkers) {
    // A Worker may not use a connection another request opened, so each statement has its own.
    const client = new pg.Client({ connectionString: url })
    await client.connect()
    try { return (await client.query(sql, params)).rows } finally { await client.end().catch(() => undefined) }
  }
  pool ??= new pg.Pool({ connectionString: url, max: 5, allowExitOnIdle: true, idleTimeoutMillis: 500 })
  return (await pool.query(sql, params)).rows
}

export async function control<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new DatabaseTimeoutError(TIMEOUT_MS)), TIMEOUT_MS) })
  return Promise.race([run(sql, params), limit]).finally(() => clearTimeout(timer)) as Promise<T[]>
}
export async function closeControl() { const p = pool; pool = null; await p?.end() }
