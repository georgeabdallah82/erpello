import { control } from '@/lib/control/db'
import { knownFeatures, type FeatureId } from '@/lib/features'
import { MODULE_IDS, knownModules, type ModuleId } from '@/lib/modules'
import { open, seal } from '@/lib/seal'

export type Company = { id: string; slug: string; name: string; databaseUrl: string; modules: ModuleId[]; off: FeatureId[] }
type Row = { id: string; slug: string; name: string; database_url_sealed: string; modules: string[]; features_off: string[] }
export const COMPANY_COLUMNS = 'c.id, c.slug, c.name, c.database_url_sealed, c.modules, c.features_off'

export async function companyFromRow(row: Row): Promise<Company> {
  const databaseUrl = await open('company-database', row.id, row.database_url_sealed)
  if (!databaseUrl) throw new Error(`The database address of company ${row.id} can't be opened. Was DATA_ENCRYPTION_KEY changed?`)
  return { id: row.id, slug: row.slug, name: row.name, databaseUrl, modules: knownModules(row.modules), off: knownFeatures(row.features_off) }
}

// Every active company, the update-first (canary) ones first. For scheduled jobs and scripts, never for a page.
export async function activeCompanies(): Promise<Company[]> {
  const rows = await control<Row>(`SELECT ${COMPANY_COLUMNS} FROM company c WHERE c.status = 'active' ORDER BY c.is_canary DESC, c.created_at, c.id`)
  return Promise.all(rows.map(companyFromRow))
}

export const newCompanyId = () => `co_${crypto.randomUUID().replaceAll('-', '')}`
export async function registerCompany(input: { id?: string; slug: string; name: string; databaseUrl: string; canary?: boolean; ownerEmail?: string; schemaVersion?: string; modules?: ModuleId[]; off?: FeatureId[] }): Promise<Company> {
  const id = input.id ?? newCompanyId(), modules = input.modules ?? [...MODULE_IDS], off = input.off ?? []
  await control('INSERT INTO company (id, slug, name, database_url_sealed, is_canary, owner_email, schema_version, modules, features_off, schema_checked_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())', [id, input.slug, input.name, await seal('company-database', id, input.databaseUrl), !!input.canary, input.ownerEmail ?? null, input.schemaVersion ?? null, modules, off])
  return { id, slug: input.slug, name: input.name, databaseUrl: input.databaseUrl, modules, off }
}

export async function renameCompany(id: string, name: string) { await control('UPDATE company SET name = $2 WHERE id = $1', [id, name]) }
export async function activeCompany(id: string): Promise<Company | null> {
  const [row] = await control<Row>(`SELECT ${COMPANY_COLUMNS} FROM company c WHERE c.id = $1 AND c.status = 'active'`, [id])
  return row ? companyFromRow(row) : null
}
