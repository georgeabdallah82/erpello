import { Client as NeonClient } from '@neondatabase/serverless'
import pg from 'pg'
import { runAsCompany } from '@/lib/company/current'
import { activeCompany, companyFromRow, newCompanyId, registerCompany, type Company } from '@/lib/control/companies'
import { control, controlUrl, isNeon } from '@/lib/control/db'
import { createLink, membersOf, normalEmail, validEmail } from '@/lib/control/people'
import { SCHEMA_VERSION } from '@/lib/generated/schema-version'
import { db } from '@/lib/prisma'
import type { FeatureId } from '@/lib/features'
import type { ModuleId } from '@/lib/modules'
import { onWorkers } from '@/lib/request-context'
import { slugify } from '@/lib/slug'
import { userError } from '@/lib/user-error'

// For whoever runs Erpello: the operator's page and scripts/company.ts. Never for a company's own staff.

// The same database under its pooled or its direct name.
const place = (url: string) => { const p = new URL(url); return `${p.hostname.toLowerCase().replace('-pooler.', '.')}:${p.port || 5432}${p.pathname}` }
export function readDatabaseUrl(raw: unknown): string {
  // Neon also offers the address as a command: psql 'postgresql://...'
  const url = String(raw ?? '').trim().replace(/^psql\s+/, '').replace(/^(['"])(.*)\1$/, '$2')
  if (!/^postgres(ql)?:\/\//.test(url) || url.length > 1000) throw userError('operator.err.address')
  try { if (new URL(url).pathname.length > 1) return url } catch {}
  throw userError('operator.err.address')
}

type Client = { connect(): Promise<unknown>; query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>; end(): Promise<void>; on(event: 'error', work: () => void): unknown }
async function connect(url: string): Promise<Client> {
  // Neon's direct address: the pooled one is not meant for set-up. A Worker reaches Neon over a WebSocket.
  const config = { connectionString: url.replace('-pooler.', '.'), connectionTimeoutMillis: 15_000 }
  const client = (isNeon(url) && onWorkers ? new NeonClient(config) : new pg.Client(config)) as unknown as Client
  client.on('error', () => {})
  try { await client.connect() } catch (error) {
    console.error('[operator] a new company\'s database could not be opened:', (error as { code?: string })?.code ?? (error instanceof Error ? error.name : 'unknown'))
    throw userError('operator.err.connect')
  }
  return client
}

async function freeSlug(name: string) {
  const base = slugify(name).slice(0, 32).replace(/^-+|-+$/g, '') || 'company'
  return (await control('SELECT 1 FROM company WHERE slug = $1', [base])).length ? `${base}-${crypto.randomUUID().slice(0, 6)}` : base
}

// Sets up an EMPTY database as a company, with its owner, and lists it. All or nothing: tables, first records and owner
// are one transaction there, finished only once the company is listed here, so a failure leaves the database empty.
export async function createCompany(input: { name: string; slug?: string; ownerName: string; ownerEmail: string; databaseUrl: unknown; canary?: boolean; modules?: ModuleId[]; off?: FeatureId[] }): Promise<{ company: Company; token: string }> {
  const name = input.name.trim().slice(0, 120), ownerName = input.ownerName.trim().slice(0, 120), email = normalEmail(input.ownerEmail), url = readDatabaseUrl(input.databaseUrl)
  if (!name || !ownerName) throw userError('operator.err.name')
  if (!validEmail(email)) throw userError('operator.err.email')
  // One database per company is what keeps companies apart, so the same database is never given to two.
  const taken = await control('SELECT id, slug, name, database_url_sealed, modules, features_off FROM company')
  if (input.slug && taken.some(c => c.slug === input.slug)) throw userError('operator.err.slug', 409)
  for (const other of [controlUrl(), ...await Promise.all(taken.map(async (r: any) => (await companyFromRow(r)).databaseUrl))]) if (place(other) === place(url)) throw userError('operator.err.used', 409)

  const slug = input.slug ?? await freeSlug(name), id = newCompanyId(), userId = `u_${crypto.randomUUID().replaceAll('-', '')}`
  const { COMPANY_SCHEMA } = await import('@/lib/generated/company-schema')
  const client = await connect(url)
  let company: Company | null = null
  try {
    await client.query('BEGIN')
    // Two people adding a company with the same database at the same moment: the second waits here, then finds tables.
    await client.query('SELECT pg_advisory_xact_lock(724120)')
    const { rows: [{ count }] } = await client.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'")
    if (count) throw userError('operator.err.notEmpty', 409, undefined, { count })
    // Prisma's own list of what ran, so later updates (scripts/migrate-companies.ts) continue from here.
    await client.query(`CREATE TABLE "_prisma_migrations" (id varchar(36) PRIMARY KEY NOT NULL, checksum varchar(64) NOT NULL, finished_at timestamptz, migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`)
    for (const step of COMPANY_SCHEMA) {
      await client.query(step.sql)
      await client.query('INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1, $2, $3, now(), 1)', [crypto.randomUUID(), step.checksum, step.name])
    }
    await client.query('INSERT INTO "CompanyProfile" (id, name) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name', [name])
    await client.query(`INSERT INTO "User" (id, name, email, role, "updatedAt") VALUES ($1, $2, $3, 'SUPER_ADMIN', now())`, [userId, ownerName, email])
    company = await registerCompany({ id, slug, name, databaseUrl: url, canary: input.canary, ownerEmail: email, schemaVersion: SCHEMA_VERSION, modules: input.modules, off: input.off })
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (company) await control('DELETE FROM company WHERE id = $1', [id])
    throw error
  } finally { await client.end().catch(() => {}) }
  return { company, token: await createLink({ kind: 'join', companyId: id, userId, email, byOperator: true }) }
}

// A new link for an owner who can't sign in. Someone who already joined sets a new password and 2-step login with it.
export async function ownerLink(companyId: string, rawEmail: string): Promise<{ token: string; kind: 'join' | 'reset' }> {
  const company = await activeCompany(companyId), email = normalEmail(rawEmail)
  if (!company) throw userError('operator.err.off', 409)
  const user = await runAsCompany(company, () => db.user.findUnique({ where: { email }, select: { id: true, isActive: true, role: true } }))
  if (!user || !user.isActive || user.role !== 'SUPER_ADMIN') throw userError('operator.err.notOwner', 404)
  const member = (await membersOf(company.id)).find(m => m.user_id === user.id), kind = member ? 'reset' : 'join'
  return { kind, token: await createLink({ kind, companyId: company.id, userId: user.id, email, identityId: member?.identity_id, clearsTwoStep: !!member, byOperator: true }) }
}
