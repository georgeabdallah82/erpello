import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

// Puts the company database's migrations inside the app, so the operator's page can set up a new company
// (lib/control/new-company.ts). Runs with npm install and before every build. Written with escapes only: see
// scripts/check-worker-charset.mjs.
const files = readdirSync('prisma/migrations').filter(n => /^\d/.test(n)).sort().map(name => {
  const sql = readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8')
  return { name, checksum: createHash('sha256').update(sql).digest('hex'), sql }
})
const text = JSON.stringify(files).replace(/[\u007f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
mkdirSync('lib/generated', { recursive: true })
writeFileSync('lib/generated/company-schema.ts', `// Made by scripts/bundle-schema.mjs from prisma/migrations. Not kept in git.\nexport const COMPANY_SCHEMA: { name: string; checksum: string; sql: string }[] = ${text}\n`)
writeFileSync('lib/generated/schema-version.ts', `// Made by scripts/bundle-schema.mjs.\nexport const SCHEMA_VERSION = ${JSON.stringify(files.at(-1).name)}\n`)
