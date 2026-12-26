import { parseArgs } from 'node:util'
import pg from 'pg'
import { closeControl, control, controlUrl } from '@/lib/control/db'
import { companyFromRow, registerCompany } from '@/lib/control/companies'
import { createLink, membersOf, normalEmail, validEmail } from '@/lib/control/people'
import { bindProcessToCompany } from '@/lib/company/current'
import { closeDatabases, db } from '@/lib/prisma'
import { latestMigration, migrateCompanyDatabase, migrateControl } from './lib/migrate'

// For whoever runs Erpello, never for a company's own staff.
//   npm run company -- add --slug cedar --name "Cedar Trading" --owner-name "Rana" --owner-email rana@example.com [--canary]
//       The new company's EMPTY database goes in NEW_COMPANY_DATABASE_URL, never on the command line.
//   npm run company -- link --slug cedar --email rana@example.com     a new link for an owner who can't sign in
//   npm run company -- list
// Needs CONTROL_DATABASE_URL and DATA_ENCRYPTION_KEY; APP_URL makes the printed link complete.
const { positionals: [command], values: o } = parseArgs({ allowPositionals: true, options: { slug: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, 'owner-name': { type: 'string' }, 'owner-email': { type: 'string' }, canary: { type: 'boolean' } } })
const need = (key: keyof typeof o) => { const v = String(o[key] ?? '').trim(); if (!v) throw new Error(`--${key} is missing`); return v }
const show = (token: string) => console.log(`\nSend this link privately. It works once:\n${(process.env.APP_URL || '').replace(/\/$/, '')}/join/${token}`)

async function add() {
  const slug = need('slug'), name = need('name'), ownerName = need('owner-name'), email = normalEmail(need('owner-email'))
  const url = process.env.NEW_COMPANY_DATABASE_URL || ''
  if (!/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) throw new Error('--slug: small letters, numbers and dashes only')
  if (!validEmail(email)) throw new Error('--owner-email is not an email address')
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('NEW_COMPANY_DATABASE_URL must be the new company\'s own PostgreSQL address')
  await migrateControl(controlUrl())
  const existing = await control('SELECT id, slug, name, database_url_sealed FROM company')
  if (existing.some(c => c.slug === slug)) throw new Error(`There is already a company with the slug ${slug}`)
  // One database per company is what keeps companies apart, so the same database is never given to two.
  const place = (u: string) => { const p = new URL(u); return `${p.hostname.replace('-pooler.', '.')}:${p.port || 5432}${p.pathname}` }
  for (const c of [url === '' ? '' : controlUrl(), ...await Promise.all(existing.map(async (r: any) => (await companyFromRow(r)).databaseUrl))]) if (place(c) === place(url)) throw new Error('That database is already in use. Every company needs its own.')
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  const { rows: [{ count }] } = await client.query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'").finally(() => client.end())
  if (count) throw new Error(`That database already has ${count} tables. Use a new, empty one: nothing was changed.`)

  await migrateCompanyDatabase(url)
  bindProcessToCompany({ id: 'new', slug, name, databaseUrl: url })
  await db.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, name }, update: { name } })
  const owner = await db.user.create({ data: { name: ownerName, email, role: 'SUPER_ADMIN' } })
  // Listed last: a failure before this leaves no half-made company, only a database to empty and use again.
  const company = await registerCompany({ slug, name, databaseUrl: url, canary: o.canary })
  await control('UPDATE company SET schema_version = $2, schema_checked_at = now() WHERE id = $1', [company.id, await latestMigration()])
  console.log(`${name} is ready.`)
  show(await createLink({ kind: 'join', companyId: company.id, userId: owner.id, email, byOperator: true }))
}

async function link() {
  const [row] = await control('SELECT id, slug, name, database_url_sealed FROM company WHERE slug = $1', [need('slug')])
  if (!row) throw new Error('No company has that slug')
  const company = await companyFromRow(row as any), email = normalEmail(need('email'))
  bindProcessToCompany(company)
  const user = await db.user.findUnique({ where: { email } })
  if (!user || !user.isActive || user.role !== 'SUPER_ADMIN') throw new Error('No active owner of that company has that email')
  const member = (await membersOf(company.id)).find(m => m.user_id === user.id)
  show(await createLink({ kind: member ? 'reset' : 'join', companyId: company.id, userId: user.id, email, identityId: member?.identity_id, clearsTwoStep: !!member, byOperator: true }))
  if (member) console.log('Opening it also clears their 2-step login; they set it up again at the next sign-in.')
}

async function list() {
  for (const c of await control('SELECT slug, name, status, is_canary, schema_version, schema_error FROM company ORDER BY created_at')) console.log(`${c.slug}  ${c.name}  ${c.status}${c.is_canary ? '  canary' : ''}  ${c.schema_version ?? '-'}${c.schema_error ? '  UPDATE FAILED' : ''}`)
}

const commands: Record<string, () => Promise<void>> = { add, link, list }
Promise.resolve().then(() => commands[command] ? commands[command]() : Promise.reject(new Error('Use: add, link or list')))
  .catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(async () => { await closeDatabases(); await closeControl() })
