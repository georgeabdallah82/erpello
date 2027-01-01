import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import { BUSINESSES, BUSINESS_IDS, FEATURES, FEATURE_IDS, closedFeatures, isBought, knownFeatures, readOff, toggleFeature, under, withinBought } from '@/lib/features'
import { MENU, itemsOf, visibleMenu } from '@/lib/menu'
import { MODULES, MODULE_IDS, type ModuleId } from '@/lib/modules'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS } from '@/lib/permissions'
import { UserError } from '@/lib/user-error'

const all = [...MODULE_IDS], pages = (bought: Parameters<typeof withinBought>[1]) => { const has = withinBought(ROLE_PERMISSIONS.SUPER_ADMIN, bought); return visibleMenu(p => has.includes(p), false, closedFeatures(bought)).flatMap(itemsOf).map(i => i.href) }
describe('the parts of a module, for each client', () => {
  it('nothing off: every page. One off: its pages go, for the client’s admin too, and nothing else', () => {
    const every = MENU.flatMap(itemsOf).map(i => i.href); assert.deepEqual(pages({ modules: all, off: [] }), every)
    const gone = (...off: (typeof FEATURE_IDS)[number][]) => { const left = pages({ modules: all, off }); return every.filter(p => !left.includes(p)) }
    assert.deepEqual(gone('serials'), ['/admin/serials']); assert.deepEqual(gone('giftCards'), ['/admin/gift-cards']); assert.deepEqual(gone('fees'), ['/admin/settings/fees'])
    assert.deepEqual(gone('orders'), ['/admin/orders', '/admin/quotes', '/admin/deliveries', '/admin/returns', '/admin/drivers', '/admin/settings/delivery-types']); assert.ok(gone('invoices').includes('/admin/debit-notes')); assert.ok(!gone('invoices').includes('/admin/customers'))
  })
  it('closes an address however it is written, and none that only looks like it', () => {
    for (const p of ['/admin/serials', '/admin/serials/abc', '/api/admin/serials', '/api/admin/%73erials', '/api//admin/serials/x', '/api/admin/serials%2Fx', '/%zz']) assert.ok(under(p, ['serials']), p)
    for (const p of ['/admin/serialsx', '/admin/stock', '/admin/orders', '/api/admin/stock/serials']) assert.ok(!under(p, ['serials']), p)
    assert.ok(!under('/admin/products', ['bulkPrices', 'importExport'])); assert.ok(under('/admin/products/import', ['importExport']))
  })
  it('names only pages and permissions that exist, and each permission’s own module', () => {
    // One with no page of its own is asked for by name where it works.
    const asked = readdirSync('.', { recursive: true, encoding: 'utf8' }).filter(p => /^(app|lib|components)\/.*\.tsx?$/.test(p) && p !== 'lib/features.ts').flatMap(p => [...readFileSync(p, 'utf8').matchAll(/(?:sees\(user, |requireFeature\(actor, |hasFeature\(|useFeature\(|sold\()('\w+')/g)].map(m => m[1]))
    for (const id of FEATURE_IDS) {
      const f = FEATURES[id]; assert.ok(f.permissions?.length || f.paths?.length || asked.includes(`'${id}'`), `nothing closes ${id}`)
      for (const p of f.paths ?? []) { const list = p.match(/^(\/api\/admin\/lists)\/|^(\/admin\/settings)\/(fees|delivery-types|discount-reasons)$/), at = p.startsWith('/api') ? `app${list ? '/api/admin/lists/[kind]' : p}` : `app/admin/(app)${list ? '/settings/[list]' : p.slice(6)}`; assert.ok(existsSync(`${at}/route.ts`) || existsSync(`${at}/page.tsx`), `${id}: ${at}`) }
      for (const p of f.permissions ?? []) { assert.ok(ALL_PERMISSIONS.includes(p), p); if (f.module !== 'base') assert.ok(MODULES[f.module].permissions.includes(p), `${id}: ${p}`) }
      if (f.needs) assert.equal(FEATURES[f.needs as typeof id]?.module, f.module)
    }
    const given = FEATURE_IDS.flatMap(id => FEATURES[id].permissions ?? []); assert.equal(new Set(given).size, given.length)
    // Every page and API asks lib/auth.ts, which is where a part is closed.
    assert.match(readFileSync('lib/auth.ts', 'utf8'), /if \(await isClosed\(user\)\) throw/); assert.match(readFileSync('lib/page.ts', 'utf8'), /isClosed\(user\)/)
  })
  it('one that needs another comes and goes with it, and goes with its module', () => {
    assert.deepEqual(toggleFeature([], 'orders', false), ['orders', 'quotes', 'drivers', 'deliveryTypes']); assert.deepEqual(toggleFeature(['orders', 'quotes', 'drivers'], 'quotes', true), ['drivers']); assert.deepEqual(toggleFeature(['serials'], 'serials', true), [])
    assert.ok(closedFeatures({ modules: ['stock'], off: [] }).includes('giftCards')); assert.ok(!closedFeatures({ modules: ['stock'], off: [] }).includes('sizes')); assert.deepEqual(closedFeatures({ modules: all, off: ['invoices'] }), ['invoices', 'debitNotes', 'onlinePayment'])
    assert.ok(!isBought({ href: '/admin/batches', permission: 'inventory.view' }, { modules: all, off: ['batches'] })); assert.ok(isBought({ href: '/admin/stock', permission: 'inventory.view' }, { modules: all, off: ['batches'] }))
  })
  it('reads what the super admin sends strictly, and what is stored kindly', () => {
    assert.deepEqual(readOff(['quotes', 'sizes']), ['sizes', 'quotes']); for (const bad of [['gold'], ['sizes', 'sizes'], 'sizes', undefined]) assert.throws(() => readOff(bad), UserError)
    assert.deepEqual(knownFeatures(['gold', 'sizes']), ['sizes']); assert.deepEqual(knownFeatures(null), [])
  })
  it('every kind of business is a set that can be saved, and keeps its counter', () => {
    for (const id of BUSINESS_IDS) { const b: { modules: ModuleId[]; off: (typeof FEATURE_IDS)[number][] } = BUSINESSES[id]; assert.equal(readOff(b.off).length, b.off.length, id); for (const m of b.modules) for (const n of MODULES[m].needs) assert.ok(b.modules.includes(n), id) }
    for (const id of ['supermarket', 'thrift', 'gifts', 'clothing', 'electronics'] as const) for (const p of ['/admin/till', '/admin/products', '/admin/customers', '/admin/stock']) assert.ok(pages(BUSINESSES[id]).includes(p), `${id} ${p}`)
    assert.ok(pages(BUSINESSES.supermarket).includes('/admin/batches')); assert.ok(!pages(BUSINESSES.thrift).includes('/admin/orders'))
  })
})
