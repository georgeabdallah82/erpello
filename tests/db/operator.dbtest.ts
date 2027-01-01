import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import { admin, emptyDatabase, twoCompanies } from './setup'
import { ERPELLO, activity } from '@/lib/activity'
import { runAsCompany } from '@/lib/company/current'
import { control } from '@/lib/control/db'
import { createCompany, ownerLink, readDatabaseUrl } from '@/lib/control/new-company'
import { allCompanies, createOperatorLink, operatorByEmail, readOperatorLink, setCompanyModules, setCompanyStatus, useOperatorLink } from '@/lib/control/operators'
import { accessTo, identityByEmail, joinAsNew, readLink, resetPassword } from '@/lib/control/people'
import { operatorAccess, openAsOperator } from '@/lib/control/visits'
import { COMPANY_SCHEMA } from '@/lib/generated/company-schema'
import { ITS_PEOPLE } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db)
const world = twoCompanies()
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const tables = async (url: string) => (await admin("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'", url))[0].n
const input = (databaseUrl: string, more: object = {}) => ({ name: 'Olive & Co', ownerName: 'Lina', ownerEmail: 'Lina@Olive.example ', databaseUrl, ...more })

describe('adding a company from the operator\'s page', () => {
  it('the migrations inside the app are the ones in the repository', () => {
    const files = readdirSync('prisma/migrations').filter(n => /^\d/.test(n)).sort()
    assert.deepEqual(COMPANY_SCHEMA.map(s => s.name), files, 'run npm run schema:bundle')
    for (const s of COMPANY_SCHEMA) assert.equal(createHash('sha256').update(readFileSync(`prisma/migrations/${s.name}/migration.sql`)).digest('hex'), s.checksum)
  })
  it('makes exactly the database that prisma migrate makes, with its owner, and later updates continue from it', async () => {
    const url = await emptyDatabase('olive'), { company, token } = await createCompany(input(url))
    const shape = `SELECT (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal) AS triggers, (SELECT count(*)::int FROM pg_constraint) AS rules, (SELECT count(*)::int FROM pg_indexes WHERE schemaname = 'public') AS indexes, (SELECT count(*)::int FROM "LedgerAccount") AS accounts`
    assert.deepEqual(await admin(shape, url), await admin(shape, world.a.databaseUrl))
    assert.equal(spawnSync('npx', ['prisma', 'migrate', 'diff', '--from-url', url, '--to-schema-datamodel', 'prisma', '--exit-code']).status, 0)
    const deploy = spawnSync('npx', ['prisma', 'migrate', 'deploy'], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: url } })
    assert.equal(deploy.status, 0, deploy.stderr); assert.match(deploy.stdout, /No pending migrations/)
    const link = await readLink(token)
    assert.deepEqual([link?.kind, link?.email, link?.company], ['join', 'lina@olive.example', 'Olive & Co'])
    await runAsCompany(company, async () => {
      assert.deepEqual((await db.user.findMany()).map(u => [u.name, u.email, u.role, u.id === link!.user_id]), [['Lina', 'lina@olive.example', 'SUPER_ADMIN', true]])
      assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).name, 'Olive & Co')
    })
  })
  it('never gives a database to two companies, also when both are added at the same moment', async () => {
    await assert.rejects(createCompany(input(world.a.databaseUrl)), key('operator.err.used'))
    await assert.rejects(createCompany(input(process.env.CONTROL_DATABASE_URL!)), key('operator.err.used'))
    const url = await emptyDatabase('race'), results = await Promise.allSettled([1, 2, 3].map(() => createCompany(input(url, { name: 'Race' }))))
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal((await control("SELECT 1 FROM company WHERE name = 'Race'")).length, 1)
  })
  it('leaves the database empty, and lists nothing, when something fails on the way', async () => {
    const url = await emptyDatabase('fails')
    await control('ALTER TABLE company RENAME COLUMN owner_email TO other')
    try { await assert.rejects(createCompany(input(url, { name: 'Fails' }))) } finally { await control('ALTER TABLE company RENAME COLUMN other TO owner_email') }
    assert.equal(await tables(url), 0)
    assert.equal((await control("SELECT 1 FROM company WHERE name = 'Fails'")).length, 0)
    await createCompany(input(url, { name: 'Fails' }))
  })
  it('refuses what is not a database address, and one that does not open, without showing it', async () => {
    for (const bad of ['', 'https://x.neon.tech/db', 'erpello.workers.dev', 'postgresql://host']) assert.throws(() => readDatabaseUrl(bad), key('operator.err.address'), bad)
    assert.equal(readDatabaseUrl(" psql 'postgresql://a:b@h/db?sslmode=require' "), 'postgresql://a:b@h/db?sslmode=require')
    await assert.rejects(createCompany(input('postgresql://u:secret@127.0.0.1:1/none')), key('operator.err.connect'))
  })
})

describe('turning a company off, and links for owners', () => {
  it('off closes it for its people at once, touches no other, and on opens it again', async () => {
    const { company, token } = await createCompany(input(await emptyDatabase('off'), { name: 'Off', ownerEmail: 'off@x.example' }))
    assert.ok(await joinAsNew(token, 'hash'))
    const person = (await identityByEmail('off@x.example'))!
    assert.ok(await accessTo(person.id, company.id))
    assert.ok(await setCompanyStatus(company.id, 'suspended'))
    assert.equal(await accessTo(person.id, company.id), null)
    await assert.rejects(ownerLink(company.id, 'off@x.example'), key('operator.err.off'))
    assert.deepEqual((await allCompanies()).filter(c => c.status === 'suspended').map(c => c.name), ['Off'])
    assert.ok(await setCompanyStatus(company.id, 'active')); assert.ok(await accessTo(person.id, company.id))
    const again = await ownerLink(company.id, 'OFF@x.example')
    assert.equal(again.kind, 'reset'); assert.ok(await resetPassword(again.token, 'other'))
    await assert.rejects(ownerLink(company.id, 'lina@olive.example'), key('operator.err.notOwner'), 'an owner of another company')
  })
})

describe('the operator\'s own sign-in', () => {
  it('is made by a link that works once, and is not a company person\'s sign-in', async () => {
    const first = await createOperatorLink('me@run.example'), token = await createOperatorLink('me@run.example')
    assert.equal(await readOperatorLink(first), null, 'a new link replaces the older one')
    assert.equal(await readOperatorLink(token), 'me@run.example'); assert.equal(await readLink(token), null)
    const results = await Promise.all([1, 2, 3].map(n => useOperatorLink(token, `hash-${n}`)))
    assert.equal(results.filter(Boolean).length, 1)
    assert.ok(await operatorByEmail('me@run.example')); assert.equal(await identityByEmail('me@run.example'), null)
  })
  it('a second link starts it afresh: 2-step login off, older sessions ended', async () => {
    await control("UPDATE operator_account SET totp_enabled_at = now(), totp_secret = 'x', sessions_revoked_at = NULL")
    await useOperatorLink(await createOperatorLink('me@run.example'), 'new')
    const o = (await operatorByEmail('me@run.example'))!
    assert.deepEqual([o.password_hash, o.totp_secret, o.totp_enabled_at, !!o.sessions_revoked_at], ['new', null, null, true])
  })
  it('a company owner with the same email can never reset it', async () => {
    const { token } = await createCompany(input(await emptyDatabase('same'), { name: 'Same', ownerEmail: 'me@run.example' }))
    await joinAsNew(token, 'their-hash')
    const link = await ownerLink((await allCompanies()).find(c => c.name === 'Same')!.id, 'me@run.example')
    await resetPassword(link.token, 'stolen')
    assert.equal((await operatorByEmail('me@run.example'))!.password_hash, 'new')
  })
})

describe('the super admin inside a client\'s company', () => {
  it('goes into any client, also one that is turned off, and into no other with it', async () => {
    await useOperatorLink(await createOperatorLink('boss@run.example'), 'hash'); const boss = (await operatorByEmail('boss@run.example'))!
    assert.equal((await openAsOperator(boss, world.a.id)).id, world.a.id); await openAsOperator(boss, world.a.id)
    const access = (await operatorAccess(boss, world.a.id))!; assert.deepEqual([access.operator, access.userId, access.company.databaseUrl], [true, boss.id, world.a.databaseUrl])
    await runAsCompany(world.a, async () => {
      assert.deepEqual((await db.user.findMany({ where: { id: boss.id } })).map(u => [u.name, u.role, u.isActive]), [['Erpello', 'OPERATOR', true]])
      assert.equal(await db.auditLog.count({ where: { actorId: boss.id, action: 'operator.opened' } }), 2); assert.equal(await db.user.count({ where: { ...ITS_PEOPLE, id: boss.id } }), 0, 'not one of the client\'s people')
      assert.equal(await db.user.count({ where: { email: 'boss@run.example' } }), 0, 'the client never sees the super admin\'s email')
    })
    await runAsCompany(world.b, async () => { assert.equal(await db.user.count({ where: { id: boss.id } }), 0) })
    await setCompanyStatus(world.a.id, 'suspended'); assert.ok(await operatorAccess(boss, world.a.id)); await setCompanyStatus(world.a.id, 'active')
    await assert.rejects(openAsOperator(boss, 'co_none'), key('operator.err.gone')); assert.equal(await operatorAccess(boss, 'co_none'), null)
    // It is not a membership: the operator is nobody in the companies' own sign-in.
    assert.equal(await accessTo(boss.id, world.a.id), null)
  })
  it('the activity log opens on the company\'s own people; what the super admin did is listed by itself, never hidden', async () => {
    const boss = (await operatorByEmail('boss@run.example'))!, page = { page: 1, size: 50 }
    await runAsCompany(world.a, async () => {
      const rana = await db.user.create({ data: { name: 'Rana', email: 'log@cedar.example', role: 'ADMIN' } })
      await db.auditLog.createMany({ data: [{ actorId: rana.id, action: 'product.updated', entity: 'Product' }, { actorId: null, action: 'books.updated', entity: 'Setting' }, { actorId: boss.id, action: 'product.deleted', entity: 'Product' }] })
      const all = await activity(page), mine = await activity({ ...page, who: ERPELLO }), hers = await activity({ ...page, who: rana.id })
      assert.ok(all.rows.every(r => r.actorId !== boss.id)); assert.deepEqual(all.rows.filter(r => ['product.updated', 'books.updated'].includes(r.action)).length, 2); assert.equal(all.byErpello, 3); assert.ok(!all.people.some(p => p.id === boss.id))
      assert.deepEqual(mine.rows.map(r => r.action), ['product.deleted', 'operator.opened', 'operator.opened']); assert.deepEqual(hers.rows.map(r => r.action), ['product.updated'])
      assert.equal((await activity({ ...page, who: 'nobody' })).who, '')
    })
    await runAsCompany(world.b, async () => { const { rows, byErpello } = await activity({ ...page, who: ERPELLO }); assert.deepEqual([rows.length, byErpello], [0, 0]) })
  })
  it('modules are each client\'s own', async () => {
    const { company } = await createCompany(input(await emptyDatabase('mods'), { name: 'Mods', modules: ['stock'] })), of = async (name: string) => (await allCompanies()).find(c => c.name === name)!.modules
    assert.deepEqual([company.modules, await of('Mods'), await of('Cedar Trading')], [['stock'], ['stock'], ['stock', 'buying', 'selling', 'till', 'accounting']])
    await setCompanyModules(company.id, [], ['serials']); assert.deepEqual([await of('Mods'), await of('Cedar Trading')], [[], ['stock', 'buying', 'selling', 'till', 'accounting']]); await assert.rejects(setCompanyModules('co_none', [], []), key('operator.err.gone'))
    const off = async (name: string) => (await allCompanies()).find(c => c.name === name)!.off
    assert.deepEqual([company.off, await off('Mods'), await off('Cedar Trading')], [[], ['serials'], []])
  })
})
