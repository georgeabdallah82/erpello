import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { twoCompanies } from './setup'
import { NoCompanyError, bindProcessToCompany, currentCompany, runAsCompany } from '@/lib/company/current'
import { forEachCompany } from '@/lib/company/jobs'
import { companyKey } from '@/lib/files'
import * as prisma from '@/lib/prisma'
import { guardWrites } from './guard'

// Two companies with the SAME record ids, emails and numbers: code working for one must never see or change the other's.
const db = guardWrites(prisma.db)
const world = twoCompanies(async company => {
  await db.companyProfile.upsert({ where: { id: 1 }, create: { id: 1, name: company.name }, update: { name: company.name } })
  await db.user.create({ data: { id: 'user_1', name: `Owner of ${company.name}`, email: 'same@example.com', role: 'SUPER_ADMIN' } })
  await db.setting.create({ data: { key: 'same-key', value: company.name } })
})

describe('one company never reaches another', () => {
  it('the same id, email and key give each company its own record', async () => {
    for (const company of [world.a, world.b]) await runAsCompany(company, async () => {
      assert.equal((await db.user.findUnique({ where: { id: 'user_1' } }))?.name, `Owner of ${company.name}`)
      assert.equal((await db.user.findUnique({ where: { email: 'same@example.com' } }))?.name, `Owner of ${company.name}`)
      assert.equal((await db.companyProfile.findUnique({ where: { id: 1 } }))?.name, company.name)
      assert.equal(await db.user.count(), 1)
      assert.equal((await db.$queryRaw<any[]>`SELECT value FROM "Setting" WHERE key = 'same-key'`)[0].value, company.name)
    })
  })
  it('a change made for one leaves the other as it was, and so does a delete of everything', async () => {
    await runAsCompany(world.a, () => db.setting.updateMany({ where: { key: 'same-key' }, data: { value: 'changed' } }))
    await runAsCompany(world.a, () => db.setting.deleteMany({ where: { key: { not: '' } } }))
    assert.equal(await runAsCompany(world.a, () => db.setting.count({ where: { key: 'same-key' } })), 0)
    assert.equal((await runAsCompany(world.b, () => db.setting.findUnique({ where: { key: 'same-key' } })))?.value, world.b.name)
  })
  it('200 mixed pieces of work at once, transactions included, each see only their own company', async () => {
    await Promise.all(Array.from({ length: 200 }, (_, i) => {
      const company = i % 2 ? world.a : world.b
      return runAsCompany(company, async () => {
        if (i % 5 === 0) await db.$transaction(async tx => {
          await tx.setting.create({ data: { key: `work-${i}`, value: company.name } })
          await new Promise(resolve => setTimeout(resolve, i % 7))
          assert.equal((await tx.user.findUniqueOrThrow({ where: { id: 'user_1' } })).name, `Owner of ${company.name}`)
        }, { maxWait: 15_000 })
        else assert.equal((await db.user.findUniqueOrThrow({ where: { id: 'user_1' } })).name, `Owner of ${company.name}`)
      })
    }))
    for (const company of [world.a, world.b]) {
      const rows = await runAsCompany(company, () => db.setting.findMany({ where: { key: { startsWith: 'work-' } } }))
      assert.equal(rows.length, 20)
      assert.ok(rows.every(r => r.value === company.name))
    }
    assert.equal(prisma.databaseClientStats().busy, 0)
  })
  it('a query written for one company still belongs to it when awaited inside the other', async () => {
    let query: any
    await runAsCompany(world.a, () => { query = db.companyProfile.findUnique({ where: { id: 1 } }); return null })
    assert.equal((await runAsCompany(world.b, async () => await query)).name, world.a.name)
  })
  it('an list transaction runs in the right company and is all or nothing', async () => {
    await runAsCompany(world.b, async () => {
      await assert.rejects(async () => { await db.$transaction([db.setting.create({ data: { key: 'array', value: '1' } }), db.setting.create({ data: { key: 'array', value: '2' } })]) })
      assert.equal(await db.setting.count({ where: { key: 'array' } }), 0)
    })
  })
  it('jobs run once for each company, inside it; one that fails does not stop the other', async () => {
    const seen: string[] = []
    const results = await forEachCompany(async company => {
      seen.push((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).name)
      if (company.id === world.a.id) throw new Error('broken books')
    })
    assert.deepEqual(seen.sort(), [world.a.name, world.b.name])
    assert.deepEqual(results.map(r => [r.company, r.ok]).sort(), [[world.a.id, false], [world.b.id, true]].sort())
  })
  it('the same file address means each company\'s own file, and no address climbs out', async () => {
    const of = (company: typeof world.a, path: string) => runAsCompany(company, () => companyKey(path))
    assert.equal(await of(world.a, 'branding/logo.png'), `companies/${world.a.id}/branding/logo.png`)
    assert.equal(await of(world.b, 'branding/logo.png'), `companies/${world.b.id}/branding/logo.png`)
    for (const bad of [`../${world.b.id}/branding/logo.png`, 'a/../../x', '/x', 'a//b', '', './x', 'a/..', 'a\\b']) await assert.rejects(of(world.a, bad), /Not a file path/, bad)
  })
  it('without a company nothing runs: there is no default', async () => {
    bindProcessToCompany(null)
    await assert.rejects(async () => { await db.user.count() })
    await assert.rejects(currentCompany())
    assert.equal(new NoCompanyError().message, 'UNAUTHORIZED')
  })
})
