import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Reads the code and fails when a rule that keeps the data safe is broken (CLAUDE.md).   npm run backend:audit
// Every exported method of every API route is checked on its own, so one guarded method can't hide an unguarded one.

// Before a session exists there is no permission to check. Each of these proves who it is another way.
const NO_SESSION = {
  'app/api/admin/login/route.ts': 'the email and password themselves',
  'app/api/admin/login/code/route.ts': 'a ticket the password step signed',
  'app/api/admin/login/enroll/route.ts': 'a ticket the password step signed',
  'app/api/admin/login/company/route.ts': 'a ticket the code step signed',
  'app/api/admin/join/route.ts': 'a one-use link',
  'app/api/admin/logout/route.ts': 'only forgets this browser',
  'app/api/health/route.ts': 'says nothing about any company',
}
// Whoever runs Erpello signs in apart from every company (docs/decisions/004-operator.md).
for (const name of ['login', 'login/code', 'login/enroll', 'join', 'logout']) NO_SESSION[`app/api/operator/${name}/route.ts`] = 'the same steps, for the operator'
NO_SESSION['app/api/operator/leave/route.ts'] = 'only forgets this browser'
// The app's own schedule: no person, no company of its own; it goes through forEachCompany.
const JOB = /^app\/api\/internal\//
const OPERATOR = /^app\/api\/operator\//
// Private links: the signed link is the proof, and says which company (lib/company/link.ts).
const LINK = /^app\/api\/(?:link|pay)\//
// Signed in is enough: a person's own account, and their own company's files.
const OWN_ACCOUNT = ['companies', 'profile', 'password', 'backup-codes', 'reauth'].map(n => `app/api/admin/${n}/route.ts`).concat('app/api/files/[...path]/route.ts')

export function auditRoute(path, text) {
  const found = []
  const parts = text.split(/^(?=export (?:const|async function|function) (?:GET|HEAD|POST|PUT|PATCH|DELETE)\b)/m).filter(part => /^export (?:const|async function|function) /.test(part))
  if (!parts.length) found.push(`${path}: no exported method could be read`)
  for (const part of parts) {
    const method = part.match(/^export (?:const|async function|function) (\w+)/)[1], changes = !['GET', 'HEAD'].includes(method), at = `${path} ${method}`
    if (JOB.test(path)) {
      if (!/await requireJob\(/.test(part)) found.push(`${at}: does not check the job's pass`)
    } else if (LINK.test(path)) {
      if (!/await throughLink\(/.test(part)) found.push(`${at}: does not go through the signed link`)
      if (changes && !/\baudit\(|\bsettlePayment\(/.test(part)) found.push(`${at}: changes data without audit()`)
    } else if (OPERATOR.test(path) && !NO_SESSION[path]) {
      if (!/await requireOperator\(/.test(part)) found.push(`${at}: does not check for an operator`)
      if (changes && !/\boperatorLog\(/.test(part)) found.push(`${at}: changes data without operatorLog()`)
    } else if (!NO_SESSION[path]) {
      const permission = /await requirePermission\(/.test(part), staff = /await require(?:Staff|OwnAccount)\(/.test(part)
      if (!permission && !staff) found.push(`${at}: checks neither a session nor a permission`)
      else if (changes && !permission && !OWN_ACCOUNT.includes(path)) found.push(`${at}: changes data without requirePermission()`)
      if (changes && !/\baudit\(|\bopenCompany\(/.test(part)) found.push(`${at}: changes data without audit()`)
    }
    if (path !== 'app/api/health/route.ts' && !/= route\(/.test(part)) found.push(`${at}: not wrapped in route(), so an error could reach the browser untranslated`)
  }
  if (/['"]op-company['"]/.test(text) && /\bsetTicket\(/.test(text) && !['app/api/operator/companies/open/route.ts', 'app/api/operator/login/code/route.ts'].includes(path)) found.push(`${path}: opens a company as the operator`)
  // The operator's pages never open a company's records themselves (they go in, and are then under every rule of a company's page), and no company's page asks for an operator.
  if (OPERATOR.test(path) && /@\/lib\/(?:prisma|audit|auth)'/.test(text)) found.push(`${path}: opens a company's own data`)
  if (!OPERATOR.test(path) && /\b(?:requireOperator|setCompanyStatus|setCompanyModules|createCompany|ownerLink|openAsOperator)\(/.test(text)) found.push(`${path}: uses what only the operator may`)
  if (!LINK.test(path) && /\bthroughLink\(/.test(text)) found.push(`${path}: opens a company by a link, where people are signed in`)
  if (!JOB.test(path) && /\bforEachCompany\(|\bactiveCompanies\(/.test(text)) found.push(`${path}: works through every company outside a scheduled job`)
  // The company comes from the session, never from the browser.
  if (/\b(?:body|query|params|searchParams|headers)\b[^\n]{0,40}\b(?:companyId|company_id|tenant)\b/i.test(text)) found.push(`${path}: reads a company from the request`)
  if (/\brunAsCompany\(|\bbindProcessToCompany\(/.test(text) && path !== 'app/api/admin/join/route.ts') found.push(`${path}: chooses a company itself`)
  return found
}

// Rules for every server file.
const MAY = {
  client: ['lib/prisma.ts'], bind: ['lib/company/current.ts'], bucket: ['lib/files.ts'],
  // Kept between requests: each is keyed by company, by request, or holds nothing of a company.
  kept: ['lib/prisma.ts', 'lib/company/current.ts', 'lib/session.ts', 'lib/request-context.ts', 'lib/db-request-stats.ts', 'lib/control/db.ts'],
}
export function auditFile(path, text) {
  const found = []
  const code = text.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n')
  if (/new PrismaClient\(/.test(code) && !MAY.client.includes(path)) found.push(`${path}: opens its own database client; use db from lib/prisma.ts`)
  if (/\bbindProcessToCompany\(/.test(code) && !MAY.bind.includes(path)) found.push(`${path}: binds a company to the whole process`)
  if (/\.env\b[^\n]*\bFILES\b/.test(code) && !MAY.bucket.includes(path)) found.push(`${path}: opens the file store itself; use lib/files.ts`)
  if (/^(?:export )?(?:let\b|const \w+(?::[^=\n]+)? = [^\n]*new (?:Map|WeakMap|AsyncLocalStorage)\b)|globalThis(?: as any\)|\[)/m.test(code) && !MAY.kept.includes(path)) found.push(`${path}: keeps something between requests, which could be another company's`)
  if (/\bunstable_cache\b|\brevalidate(?:Tag|Path)\b|['"]use cache['"]|\bcaches\.default\b|export const revalidate\b/.test(code)) found.push(`${path}: uses a shared cache, which does not know companies`)
  if (/\bmock-?store\b/i.test(code)) found.push(`${path}: mentions a mock store; Erpello never shows made-up data`)
  return found
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  return (await Promise.all(entries.map(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))).flat().filter(f => /\.tsx?$/.test(f))
}
async function main() {
  const files = (await Promise.all(['app', 'lib', 'components'].map(walk))).flat().concat('proxy.ts', 'worker.ts')
  const found = []
  let routes = 0
  for (const file of files) {
    const text = await readFile(file, 'utf8')
    if (/^app\/api\/.*route\.ts$/.test(file)) { routes++; found.push(...auditRoute(file, text)) }
    if (file !== 'worker.ts' && !/^\s*['"]use client['"]/.test(text)) found.push(...auditFile(file, text))
  }
  for (const f of found) console.error(`FAIL  ${f}`)
  if (found.length) process.exit(1)
  console.log(`Backend audit passed: ${routes} API routes, ${files.length} files.`)
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) void main()
