import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MODULES, MODULE_IDS, isBought, knownModules, readModules, toggleModule, withinModules } from '@/lib/modules'
import { MENU, itemsOf, visibleMenu } from '@/lib/menu'
import { ALL_PERMISSIONS, ROLE_PERMISSIONS, type Permission } from '@/lib/permissions'
import { UserError } from '@/lib/user-error'

const pages = (modules: Parameters<typeof withinModules>[1], operator = false) => { const has = withinModules(ROLE_PERMISSIONS.SUPER_ADMIN, modules); return visibleMenu(p => has.includes(p), operator).flatMap(itemsOf).map(i => i.href) }
describe('what a client has bought', () => {
  it('closes a module\'s pages for everyone there, the client\'s admin included, and nothing else', () => {
    assert.deepEqual(pages([...MODULE_IDS]), MENU.flatMap(itemsOf).map(i => i.href))
    const none = pages([]); for (const p of ['/admin/stock', '/admin/transfers', '/admin/labels', '/admin/locations', '/admin/purchase-orders', '/admin/suppliers', '/admin/reorder']) assert.ok(!none.includes(p), p)
    for (const p of ['/admin', '/admin/products', '/admin/categories', '/admin/users', '/admin/settings']) assert.ok(none.includes(p), p)
    assert.ok(pages(['stock']).includes('/admin/stock')); assert.ok(!pages(['stock']).includes('/admin/suppliers'))
    assert.ok(!pages(['stock', 'selling']).includes('/admin/till')); assert.ok(pages(['stock', 'selling', 'till']).includes('/admin/till/setup')); assert.deepEqual(toggleModule([], 'till', true), ['stock', 'selling', 'till'])
    for (const p of ['/admin/customers', '/admin/price-lists']) { assert.ok(!pages(['stock', 'buying', 'accounting']).includes(p), p); assert.ok(pages(['selling']).includes(p), p) }
  })
  it('no permission is in two modules, and people and settings are in none', () => {
    const all = MODULE_IDS.flatMap(id => MODULES[id].permissions); assert.equal(new Set(all).size, all.length); assert.ok(all.every(p => ALL_PERMISSIONS.includes(p)))
    for (const p of ['users.manage', 'settings.manage', 'products.view', 'activity.view'] as Permission[]) assert.ok(!all.includes(p), p)
  })
  it('one module brings what it needs, and takes along what needs it', () => {
    assert.deepEqual(toggleModule([], 'buying', true), ['stock', 'buying']); assert.deepEqual(toggleModule(['stock', 'buying'], 'stock', false), []); assert.deepEqual(toggleModule(['stock', 'buying'], 'buying', false), ['stock'])
    assert.deepEqual(readModules(['stock']), ['stock']); assert.deepEqual(readModules([]), [])
    for (const bad of [['buying'], ['stock', 'stock'], ['gold'], 'stock', undefined]) assert.throws(() => readModules(bad), UserError)
    assert.deepEqual(knownModules(['gold', 'stock']), ['stock']); assert.deepEqual(knownModules(null), [])
  })
  it('says which pages a client hasn\'t bought, for the super admin', () => { assert.ok(isBought('staff', [])); assert.ok(isBought('products.view', [])); assert.ok(!isBought('payables.view', ['stock'])); assert.ok(isBought('payables.view', ['stock', 'buying'])) })
  it('the super admin has no profile page inside a client', () => { assert.ok(!pages([...MODULE_IDS], true).includes('/admin/profile')); assert.ok(pages([], true).includes('/admin')) })
})
