import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import pg from 'pg'

const run = promisify(execFile)
// Updates need Neon's direct address, not the pooled one.
export const direct = (url: string) => url.replace('-pooler.', '.')
// Neon puts a quiet database to sleep, and waking it can take longer than the 5 seconds Prisma waits.
export const patient = (url: string) => { const u = new URL(url); if (!u.searchParams.has('connect_timeout')) u.searchParams.set('connect_timeout', '60'); return u.toString() }
const hide = (text: string) => text.replace(/postgres(ql)?:\/\/\S+/g, 'postgresql://(hidden)')

// The control database: each file in control/migrations once, in order, all or nothing. A file that already ran and was
// changed afterwards stops everything.
export async function migrateControl(url: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: direct(url) })
  await client.connect()
  const done: string[] = []
  try {
    await client.query('SELECT pg_advisory_lock(724119)')
    await client.query('CREATE TABLE IF NOT EXISTS control_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
    const applied = new Map((await client.query('SELECT name, checksum FROM control_migration')).rows.map(r => [r.name, r.checksum]))
    for (const name of (await readdir('control/migrations')).filter(f => f.endsWith('.sql')).sort()) {
      const sql = await readFile(`control/migrations/${name}`, 'utf8'), checksum = createHash('sha256').update(sql).digest('hex')
      if (applied.has(name)) { if (applied.get(name) !== checksum) throw new Error(`${name} was changed after it ran. Add a new file instead.`); continue }
      await client.query('BEGIN')
      try { await client.query(sql); await client.query('INSERT INTO control_migration (name, checksum) VALUES ($1, $2)', [name, checksum]); await client.query('COMMIT') }
      catch (e) { await client.query('ROLLBACK'); throw e }
      done.push(name)
    }
  } finally { await client.end() }
  return done
}

// One company's database, with prisma migrate deploy: a failed update is recorded there and blocks the next until fixed.
export async function migrateCompanyDatabase(url: string): Promise<string> {
  try { await run('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: patient(direct(url)) }, timeout: 10 * 60_000 }) }
  catch (e: any) { throw new Error(hide(String(e.stderr || e.stdout || e.message)).trim().slice(-1500)) }
  return latestMigration()
}
export async function latestMigration() { return (await readdir('prisma/migrations')).filter(n => /^\d/.test(n)).sort().at(-1)! }
