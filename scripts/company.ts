import { parseArgs } from 'node:util'
import { closeControl, control, controlUrl } from '@/lib/control/db'
import { createCompany, ownerLink } from '@/lib/control/new-company'
import { createOperatorLink } from '@/lib/control/operators'
import { normalEmail, validEmail } from '@/lib/control/people'
import { messagesFor, translator } from '@/lib/i18n'
import { readModules } from '@/lib/modules'
import { closeDatabases } from '@/lib/prisma'
import { UserError } from '@/lib/user-error'
import { migrateControl } from './lib/migrate'

// For whoever runs Erpello, never for a company's own staff.
//   npm run company -- add --slug cedar --name "Cedar Trading" --owner-name "Rana" --owner-email rana@example.com [--modules stock,buying] [--canary]
//       Without --modules it gets every module there is. The new company's EMPTY database goes in NEW_COMPANY_DATABASE_URL, never on the command line.
//   npm run company -- link --slug cedar --email rana@example.com     a new link for an owner who can't sign in
//   npm run company -- operator --email me@example.com     a link to make, or set up again, your own sign-in at /operator
//   npm run company -- list
// Needs CONTROL_DATABASE_URL and DATA_ENCRYPTION_KEY; APP_URL makes the printed link complete.
const { positionals: [command], values: o } = parseArgs({ allowPositionals: true, options: { slug: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, 'owner-name': { type: 'string' }, 'owner-email': { type: 'string' }, canary: { type: 'boolean' }, modules: { type: 'string' } } })
const need = (key: keyof typeof o) => { const v = String(o[key] ?? '').trim(); if (!v) throw new Error(`--${key} is missing`); return v }
const show = (path: string) => console.log(`\nSend this link privately. It works once:\n${(process.env.APP_URL || '').replace(/\/$/, '')}${path}`)

async function add() {
  const slug = need('slug')
  if (!/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) throw new Error('--slug: small letters, numbers and dashes only')
  await migrateControl(controlUrl())
  const { company, token } = await createCompany({ slug, name: need('name'), ownerName: need('owner-name'), ownerEmail: need('owner-email'), databaseUrl: process.env.NEW_COMPANY_DATABASE_URL, canary: o.canary, modules: o.modules === undefined ? undefined : readModules(o.modules.split(',').map(m => m.trim()).filter(Boolean)) })
  console.log(`${company.name} is ready.`)
  show(`/join/${token}`)
}

async function link() {
  const [row] = await control<{ id: string }>('SELECT id FROM company WHERE slug = $1', [need('slug')])
  if (!row) throw new Error('No company has that slug')
  const { kind, token } = await ownerLink(row.id, need('email'))
  show(`/join/${token}`)
  if (kind === 'reset') console.log('Opening it also clears their 2-step login; they set it up again at the next sign-in.')
}

async function operator() {
  const email = normalEmail(need('email'))
  if (!validEmail(email)) throw new Error('--email is not an email address')
  await migrateControl(controlUrl())
  show(`/operator/join/${await createOperatorLink(email)}`)
}

async function list() {
  for (const c of await control('SELECT slug, name, status, is_canary, schema_version, schema_error FROM company ORDER BY created_at')) console.log(`${c.slug}  ${c.name}  ${c.status}${c.is_canary ? '  canary' : ''}  ${c.schema_version ?? '-'}${c.schema_error ? '  UPDATE FAILED' : ''}`)
}

const commands: Record<string, () => Promise<void>> = { add, link, operator, list }
Promise.resolve().then(() => commands[command] ? commands[command]() : Promise.reject(new Error('Use: add, link, operator or list')))
  .catch(e => { console.error(e instanceof UserError ? translator(messagesFor('en'))(e.key, e.vars) : e instanceof Error ? e.message : e); process.exitCode = 1 })
  .finally(async () => { await closeDatabases(); await closeControl() })
