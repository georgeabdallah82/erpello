import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { admin, emptyDatabase, twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { control } from '@/lib/control/db'
import { registerCompany } from '@/lib/control/companies'
import * as prisma from '@/lib/prisma'
import { guardWrites } from './guard'

// The starting database (docs/decisions/002-baseline.md): the rules PostgreSQL itself keeps, and the update script.
const db = guardWrites(prisma.db)
const world = twoCompanies()
const inA = <T>(work: () => Promise<T>) => runAsCompany(world.a, work)

describe('the database keeps the books right by itself', () => {
  it('has every table, trigger and rule', async () => {
    const [row] = await admin(`SELECT (SELECT count(*)::int FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations') AS tables,
      (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal) AS triggers, (SELECT count(*)::int FROM "LedgerAccount") AS accounts`, world.a.databaseUrl)
    // The last ones: 2 tables for salespeople, 2 for promotions and 1 for points, with 3 triggers and an account for points.
    // And 2 for lists of sizes and colours.
    // And 6 for the short lists, the till's screen and returns on hold, with 3 triggers that keep taxes right. And 1 trigger for the two sides of an exchange.
    // 109 from the source, plus CompanyProfile, StaffRole, Supplier and the 2 of a delivery. 49 triggers, plus 3 that keep movements and sent transfers as they are, 2 for batches and 7 for suppliers, orders and deliveries, and 1 for entries without lines.
    assert.deepEqual(row, { tables: 141, triggers: 113, accounts: 34 })
  })
  it('matches prisma/schema.prisma', () => {
    assert.equal(spawnSync('npx', ['prisma', 'migrate', 'diff', '--from-url', world.a.databaseUrl, '--to-schema-datamodel', 'prisma', '--exit-code'], { encoding: 'utf8' }).status, 0)
  })
  let next = 0
  const entry = (debit: number, credit: number, day = '2026-05-10') => inA(() => db.$transaction(async tx => {
    const [cash, sales] = await tx.ledgerAccount.findMany({ take: 2, orderBy: { code: 'asc' } })
    return tx.journalEntry.create({ data: { date: new Date(day), number: `T-${++next}`, source: 'manual', documentKey: `manual:${next}`, currency: 'USD', memo: 'Test', lines: { create: [{ accountId: cash.id, debit, credit: 0 }, { accountId: sales.id, debit: 0, credit }] } }, include: { lines: true } })
  }))
  it('refuses an entry that does not balance, and keeps one that does from being changed or deleted', async () => {
    // As plain SQL: the check runs at COMMIT, which Prisma's adapter only reports as a closed transaction.
    await assert.rejects(admin(`BEGIN; INSERT INTO "JournalEntry" (id, number, date, memo, source, "documentKey", currency) VALUES ('bad', 'BAD', '2026-05-10', 'x', 'manual', 'bad', 'USD');
      INSERT INTO "JournalLine" (id, "entryId", "accountId", debit, credit) SELECT 'bad' || a.n, 'bad', a.id, CASE a.n WHEN 1 THEN 100 ELSE 0 END, CASE a.n WHEN 1 THEN 0 ELSE 90 END FROM (SELECT id, row_number() OVER (ORDER BY code) AS n FROM "LedgerAccount" LIMIT 2) a; COMMIT`, world.a.databaseUrl), /must balance/)
    const saved = await entry(1000, 1000)
    await assert.rejects(inA(async () => await db.journalLine.update({ where: { id: saved.lines[0].id }, data: { debit: 5 } })))
    await assert.rejects(inA(async () => await db.journalEntry.delete({ where: { id: saved.id } })))
    assert.equal(await inA(async () => await db.journalEntry.count()), 1)
  })
  it('refuses anything new in a closed month, in that company only', async () => {
    await inA(async () => await db.accountingPeriodClose.create({ data: { month: '2026-04', closedAt: new Date() } }))
    await assert.rejects(entry(500, 500, '2026-04-20'), /closed/i)
    await entry(500, 500, '2026-05-20')
    assert.equal(await runAsCompany(world.b, async () => await db.accountingPeriodClose.count()), 0)
  })
  it('refuses another currency, and deleting a role someone has', async () => {
    await inA(async () => {
      await db.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, name: 'A' }, update: {} })
      await assert.rejects(async () => { await db.companyProfile.update({ where: { id: 1 }, data: { currency: 'LBP' } }) })
      const role = await db.staffRole.create({ data: { name: 'Till', permissions: ['pos.sell'] } })
      await db.user.create({ data: { name: 'Cashier', email: 'till@example.com', role: 'SUPPORT', staffRoleId: role.id } })
      await assert.rejects(async () => { await db.staffRole.delete({ where: { id: role.id } }) })
    })
  })
})

describe('npm run db:migrate', () => {
  const run = () => spawnSync('npx', ['tsx', 'scripts/migrate-companies.ts'], { encoding: 'utf8', env: process.env })
  it('updates a company that is behind, and running it again changes nothing', async () => {
    const late = await registerCompany({ slug: 'late', name: 'Late', databaseUrl: await emptyDatabase('late') })
    for (let i = 0; i < 2; i++) { const { status, stdout, stderr } = run(); assert.equal(status, 0, stdout + stderr); assert.match(stdout, /late: updated/); assert.match(stdout, /Done: 3 companies/) }
    assert.equal(await runAsCompany(late, async () => await db.ledgerAccount.count()), 34)
  })
  it('stops at a canary that fails, touches nobody else, names it, and hides its address', async () => {
    const broken = await emptyDatabase('broken')
    await admin('CREATE TABLE "User" (id int)', broken)
    await registerCompany({ slug: 'canary', name: 'Canary', databaseUrl: broken, canary: true })
    const untouched = await emptyDatabase('untouched')
    await registerCompany({ slug: 'waiting', name: 'Waiting', databaseUrl: untouched })
    const { status, stdout, stderr } = run()
    assert.equal(status, 1)
    assert.match(stdout, /canary: FAILED/)
    assert.match(stdout, /waiting: not started/)
    assert.doesNotMatch(stdout + stderr, /postgres(ql)?:\/\/[^(]/)
    assert.equal((await admin("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'", untouched))[0].n, 0)
    assert.ok((await control("SELECT schema_error FROM company WHERE slug = 'canary'"))[0].schema_error)
  })
})

describe('npm run company -- add', () => {
  const add = (slug: string, url: string) => spawnSync('npx', ['tsx', 'scripts/company.ts', 'add', '--slug', slug, '--name', 'New Co', '--owner-name', 'Rana', '--owner-email', 'rana@example.com'], { encoding: 'utf8', env: { ...process.env, NEW_COMPANY_DATABASE_URL: url, APP_URL: 'https://app.example.com/' } })
  it('makes a company with its owner and a one-use link', async () => {
    const { status, stdout, stderr } = add('newco', await emptyDatabase('newco'))
    assert.equal(status, 0, stderr)
    assert.match(stdout, /https:\/\/app\.example\.com\/join\/[\w-]{43}/)
  })
  it('refuses a database that is in use or not empty, and changes nothing', async () => {
    assert.match(add('thief', world.a.databaseUrl).stderr, /already in use/)
    const full = await emptyDatabase('full')
    await admin('CREATE TABLE keep (id int)', full)
    assert.match(add('thief', full).stderr, /already has 1 tables/)
    assert.equal((await control("SELECT 1 FROM company WHERE slug = 'thief'")).length, 0)
  })
})
