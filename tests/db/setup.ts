import { after, before } from 'node:test'
import type { Company } from '@/lib/control/companies'
import { migrateCompanyDatabase, migrateControl } from '../../scripts/lib/migrate'
import { admin, stamp, urlOf } from '../../scripts/lib/test-databases'

// Real databases for tests/db: a control database and one database for each company, all new for each test file and
// removed afterwards. See scripts/lib/test-databases.ts.
export { admin }
process.env.AUTH_SECRET ||= 'db-test-auth-secret-0123456789abcdef'
process.env.DATA_ENCRYPTION_KEY ||= 'db-test-data-key-0123456789abcdef01'

const made: string[] = []
export async function emptyDatabase(label: string) { const name = `${stamp}_${label}`; await admin(`CREATE DATABASE ${name}`); made.push(name); return urlOf(name) }

export type World = { a: Company; b: Company }
// Two companies on the same server, each with its own database made by the real migrations.
// `seed` runs inside each company before the tests.
export function twoCompanies(seed?: (company: Company) => Promise<unknown>): World {
  const world = {} as World
  before(async () => {
    process.env.CONTROL_DATABASE_URL = await emptyDatabase('control')
    await migrateControl(process.env.CONTROL_DATABASE_URL)
    const { registerCompany } = await import('@/lib/control/companies')
    const a = await emptyDatabase('a')
    await migrateCompanyDatabase(a)
    const b = `${stamp}_b`
    await admin(`CREATE DATABASE ${b} TEMPLATE ${stamp}_a`); made.push(b)
    world.a = await registerCompany({ slug: 'cedar', name: 'Cedar Trading', databaseUrl: a })
    world.b = await registerCompany({ slug: 'jasmine', name: 'Jasmine Foods', databaseUrl: urlOf(b) })
    const { runAsCompany } = await import('@/lib/company/current')
    if (seed) for (const company of [world.a, world.b]) await runAsCompany(company, () => seed(company))
  })
  return world
}
after(async () => {
  await (await import('@/lib/prisma')).closeDatabases()
  await (await import('@/lib/control/db')).closeControl()
  // A closed connection takes a moment to be gone; dropping its database under it would fail a test that passed.
  for (let i = 0; i < 40 && (await admin(`SELECT 1 FROM pg_stat_activity WHERE datname LIKE '${stamp}%'`)).length; i++) await new Promise(r => setTimeout(r, 50))
  for (const name of made) await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
})
