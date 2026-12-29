import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { auditFile, auditRoute } from '../scripts/backend-audit.mjs'
import { patient } from '../scripts/lib/migrate'
import { pictureType } from '@/lib/files'
import { translator, messagesFor, formatDateTime } from '@/lib/i18n'
import { MENU, itemsOf, locate, visibleMenu } from '@/lib/menu'

describe('the backend audit catches what it is for', () => {
  const good = "export const POST = route(async req => {\n  const actor = await requirePermission('users.manage')\n  await audit(actor.id, 'x', 'Y')\n})\n"
  it('passes a guarded route', () => assert.deepEqual(auditRoute('app/api/admin/x/route.ts', good), []))
  it('one unguarded method is found, even next to guarded ones', () => {
    const found = auditRoute('app/api/admin/x/route.ts', good + "export const DELETE = route(async () => {\n  await db.user.deleteMany({})\n})\n")
    assert.ok(found.some(f => /DELETE: checks neither/.test(f)))
    assert.ok(found.some(f => /DELETE: changes data without audit/.test(f)))
    assert.ok(!found.some(f => /POST/.test(f)))
  })
  it('requireStaff is not enough to change company data', () => assert.ok(auditRoute('app/api/admin/x/route.ts', good.replace("requirePermission('users.manage')", 'requireStaff()')).some(f => /without requirePermission/.test(f))))
  it('covers routes outside /admin, and reads', () => assert.ok(auditRoute('app/api/pos/x/route.ts', 'export const GET = route(async () => reply(await db.user.findMany()))').length))
  it('a company taken from the request is refused', () => {
    assert.ok(auditRoute('app/api/admin/x/route.ts', good + 'const c = body.companyId').some(f => /reads a company/.test(f)))
    assert.ok(auditRoute('app/api/admin/x/route.ts', good + "const c = req.headers.get('x-company-id'), companyId = c").some(f => /reads a company/.test(f)))
  })
  it('an operator route must check for the operator, write their log and stay out of company data; no other route may do the operator\'s work', () => {
    const op = "export const POST = route(async () => {\n  const o = await requireOperator()\n  await operatorLog(o.id, 'x')\n})\n", at = 'app/api/operator/x/route.ts'
    assert.deepEqual(auditRoute(at, op), [])
    assert.ok(auditRoute(at, op.replace('requireOperator', 'requireStaff')).length); assert.ok(auditRoute(at, op.replace('operatorLog', 'log')).length)
    assert.ok(auditRoute(at, "import { db } from '@/lib/prisma'\n" + op).some(f => /own data/.test(f)))
    assert.ok(auditRoute('app/api/admin/x/route.ts', good + 'await setCompanyStatus(id)').some(f => /only the operator/.test(f)))
    for (const work of ['openAsOperator(o, id)', 'setCompanyModules(id, [])']) assert.ok(auditRoute('app/api/admin/x/route.ts', good + work).some(f => /only the operator/.test(f)), work)
    assert.ok(auditRoute(at, op + "await setTicket('op-company', o.id, id)").some(f => /opens a company as the operator/.test(f)))
  })
  it('a private link’s route goes through the signed link, and only there', () => {
    const at = 'app/api/link/[token]/route.ts', link = "export const POST = route(async () => {\n  await throughLink(token, ['quote'], work)\n  await audit(null, 'x')\n})\n"
    assert.deepEqual(auditRoute(at, link), [])
    assert.ok(auditRoute(at, link.replace('throughLink', 'readLink')).some(f => /signed link/.test(f))); assert.ok(auditRoute(at, link.replace('audit', 'log')).some(f => /audit/.test(f)))
    assert.ok(auditRoute('app/api/admin/x/route.ts', good + "await throughLink(token, ['quote'], work)").some(f => /signed in/.test(f)))
  })
  it('memory shared between requests, shared caches and a second database client are refused', () => {
    assert.ok(auditFile('lib/x.ts', 'const cache = new Map()').length)
    assert.ok(auditFile('lib/x.ts', 'let settings: Settings | null = null').length)
    assert.ok(auditFile('lib/x.ts', "export const get = unstable_cache(async () => 1)").length)
    assert.ok(auditFile('lib/x.ts', 'const db = new PrismaClient()').length)
    assert.deepEqual(auditFile('lib/x.ts', 'export function f() {\n  const seen = new Map()\n  let n = 0\n}'), [])
  })
})

describe('the brand', () => {
  it('another business\'s name is caught in text and in file names, but not in the documents about it', async () => {
    const { findBrand } = await import('../scripts/brand-check.mjs')
    for (const text of ['Yalla Haul', 'https://yallahaul.com', 'com.yallahaul.admin', 'yalla-haul', '+961 79 137 663', '96179137663']) assert.equal(findBrand('lib/x.ts', text).length, 1, text)
    assert.equal(findBrand('public/yallahaul-logo.svg', '').length, 1)
    assert.equal(findBrand('lib/x.ts', 'Erpello +961 70 123 456').length, 0)
    assert.equal(findBrand('docs/PLAN.md', 'Yalla Haul').length, 0)
  })
  it('only Erpello\'s own Worker and bucket are named', () => {
    const config = readFileSync('wrangler.jsonc', 'utf8')
    assert.match(config, /"name": "erpello"/)
    assert.match(config, /"bucket_name": "erpello-files"/)
    assert.doesNotMatch(config, /routes|custom_domain/)
  })
})

describe('language and menu', () => {
  it('fills values, keeps unknown ones visible, and uses digits 1 2 3 in Arabic', () => {
    assert.equal(translator(messagesFor('en'))('activity.page', { page: 2, pages: 9 }), 'Page 2 of 9')
    assert.match(translator(messagesFor('ar'))('activity.page', { page: 2, pages: 9 }), /2 من 9/)
    const date = formatDateTime('2026-12-26T22:30:00Z', 'ar', 'Asia/Beirut')
    assert.match(date, /27/, 'the company\'s own day')
    assert.doesNotMatch(date, /[\u0660-\u0669]/)
  })
  it('shows only pages the person may open, and finds the page for an address', () => {
    assert.deepEqual(visibleMenu(() => false).map(a => a.id), ['home'])
    assert.equal(locate(MENU, '/admin/users/x')?.item.href, '/admin/users')
    assert.equal(locate(MENU, '/admin')?.area.id, 'home')
    assert.equal(locate(MENU, '/admin/unknown'), null)
    const links = MENU.flatMap(itemsOf).map(i => i.href)
    assert.equal(new Set(links).size, links.length)
  })
})

describe('uploaded pictures', () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(12).fill(0)]).buffer
  it('are recognised by their content; SVG and pages are refused', () => {
    assert.equal(pictureType(bytes(0x89, 0x50, 0x4e, 0x47))?.type, 'image/png')
    assert.equal(pictureType(bytes(0xff, 0xd8, 0xff))?.type, 'image/jpeg')
    assert.equal(pictureType(new TextEncoder().encode('<svg xmlns="x"><script>').buffer), null)
    assert.equal(pictureType(new TextEncoder().encode('<!doctype html>').buffer), null)
    assert.equal(pictureType(new ArrayBuffer(0)), null)
  })
})

it('updating a company’s database waits for one that sleeps, and keeps what its address says', () => {
  assert.equal(patient('postgresql://u:p%40x@h.example/db?sslmode=require'), 'postgresql://u:p%40x@h.example/db?sslmode=require&connect_timeout=60')
  assert.equal(patient('postgresql://u:p@h.example/db?connect_timeout=5'), 'postgresql://u:p@h.example/db?connect_timeout=5')
})
