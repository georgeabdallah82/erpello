import { closeControl, control, controlUrl } from '@/lib/control/db'
import { companyFromRow } from '@/lib/control/companies'
import { latestMigration, migrateCompanyDatabase, migrateControl } from './lib/migrate'

// Updates the control database, then every company's own database:   npm run db:migrate
// The companies marked "canary" go first, one by one; the rest follow a few at a time. The first failure stops it: no
// further company is touched, the report names the one that failed, and running it again continues where it stopped.
// Needs CONTROL_DATABASE_URL and DATA_ENCRYPTION_KEY.
const AT_ONCE = 4

async function main() {
  const control_ = await migrateControl(controlUrl())
  console.log(control_.length ? `Control database: ran ${control_.join(', ')}` : 'Control database: up to date')
  const target = await latestMigration()
  // Suspended companies too, so one that comes back isn't behind.
  const rows = await control('SELECT id, slug, name, database_url_sealed, is_canary FROM company ORDER BY is_canary DESC, created_at, id')
  const report = new Map<string, string>(rows.map(r => [r.slug, 'not started']))
  let failed = false
  const update = async (row: any) => {
    try {
      const version = await migrateCompanyDatabase((await companyFromRow(row)).databaseUrl)
      await control('UPDATE company SET schema_version = $2, schema_error = NULL, schema_checked_at = now() WHERE id = $1', [row.id, version])
      report.set(row.slug, 'updated')
    } catch (e) {
      failed = true
      const message = e instanceof Error ? e.message : String(e)
      report.set(row.slug, `FAILED\n${message.replace(/^/gm, '      ')}`)
      await control('UPDATE company SET schema_error = $2, schema_checked_at = now() WHERE id = $1', [row.id, message.slice(0, 1000)])
    }
  }
  for (const row of rows.filter(r => r.is_canary)) if (!failed) await update(row)
  const rest = rows.filter(r => !r.is_canary)
  while (rest.length && !failed) await Promise.all(rest.splice(0, AT_ONCE).map(update))

  console.log(`\nCompanies (to ${target}):`)
  for (const [slug, state] of report) console.log(`  ${slug}: ${state}`)
  if (failed) { console.error('\nStopped at the first failure. Companies marked "not started" were not touched. Fix the cause and run it again.'); process.exitCode = 1 }
  else console.log(`\nDone: ${rows.length} ${rows.length === 1 ? 'company' : 'companies'}.`)
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }).finally(closeControl)
