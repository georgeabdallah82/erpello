import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { en } from '@/lib/i18n/en'
import { EXTRA_PERMISSIONS, PERMISSION_AREAS, areaPermissions } from '@/lib/permission-groups'
import { OWNER_ONLY_PERMISSIONS, ROLE_PERMISSIONS, cleanPermissions, hasPermission, type Permission } from '@/lib/permissions'
import { Role } from '@prisma/client'

const ALL_PERMISSIONS = ROLE_PERMISSIONS.SUPER_ADMIN

describe('lib/permissions', () => {
  describe('hasPermission', () => {
    it('grants SUPER_ADMIN every permission', () => {
      for (const permission of ALL_PERMISSIONS) {
        assert.equal(hasPermission(Role.SUPER_ADMIN, permission), true, `SUPER_ADMIN should have ${permission}`)
      }
    })

    it('grants CUSTOMER no permissions', () => {
      for (const permission of ALL_PERMISSIONS) {
        assert.equal(hasPermission(Role.CUSTOMER, permission), false, `CUSTOMER should not have ${permission}`)
      }
    })

    it('never lets ADMIN escalate its own privileges via settings.manage or users.manage', () => {
      assert.equal(hasPermission(Role.ADMIN, 'settings.manage'), false)
      assert.equal(hasPermission(Role.ADMIN, 'users.manage'), false)
      // but ADMIN can still see who has access
      assert.equal(hasPermission(Role.ADMIN, 'users.view'), true)
    })

    it('grants ADMIN every other permission besides the carve-outs', () => {
      // pos.rates: the POS's LBP rate is the owner's; a custom role can be given it.
      // accounting.reopen: reopening a closed month of the books is the owner's alone.
      const carveOuts: Permission[] = ['settings.manage', 'users.manage', 'pos.rates', 'accounting.reopen', 'approvals.rules']
      for (const permission of ALL_PERMISSIONS) {
        const expected = !carveOuts.includes(permission)
        assert.equal(hasPermission(Role.ADMIN, permission), expected, `ADMIN permission mismatch for ${permission}`)
      }
    })

    it('excludes user/content-management and settings from MANAGER', () => {
      const excluded: Permission[] = [
        'settings.manage', 'users.view', 'users.manage', 'activity.view',
        'media.manage',
        'apiCredentials.manage',
      ]
      for (const permission of excluded) {
        assert.equal(hasPermission(Role.MANAGER, permission), false, `MANAGER should not have ${permission}`)
      }
      // sanity check MANAGER still has day-to-day operational access
      assert.equal(hasPermission(Role.MANAGER, 'orders.manage'), true)
      assert.equal(hasPermission(Role.MANAGER, 'products.manage'), true)
    })

    it('limits SUPPORT to its exact allowlist', () => {
      const allowed: Permission[] = [
        'dashboard.view',
        'orders.view', 'orders.manage',
        'draftOrders.view', 'draftOrders.manage',
        'fulfillments.view', 'fulfillments.manage',
        'returns.view', 'returns.manage',
        'customers.view', 'customers.manage',
        'customerSegments.view', 'customerTags.view',
        'storeCredit.view',
      ]
      for (const permission of ALL_PERMISSIONS) {
        const expected = allowed.includes(permission)
        assert.equal(hasPermission(Role.SUPPORT, permission), expected, `SUPPORT permission mismatch for ${permission}`)
      }
      // SUPPORT must never touch money-moving or catalog-editing permissions
      assert.equal(hasPermission(Role.SUPPORT, 'orders.refund'), false)
      assert.equal(hasPermission(Role.SUPPORT, 'products.manage'), false)
      assert.equal(hasPermission(Role.SUPPORT, 'settings.manage'), false)
    })

    it('limits EDITOR to its exact allowlist', () => {
      const allowed: Permission[] = [
        'dashboard.view',
        'products.view', 'products.manage',
        'collections.view', 'collections.manage',
        'media.view', 'media.manage',
        'metafields.view', 'metafields.manage',
      ]
      for (const permission of ALL_PERMISSIONS) {
        const expected = allowed.includes(permission)
        assert.equal(hasPermission(Role.EDITOR, permission), expected, `EDITOR permission mismatch for ${permission}`)
      }
      // EDITOR must never touch orders, customers or money
      assert.equal(hasPermission(Role.EDITOR, 'orders.view'), false)
      assert.equal(hasPermission(Role.EDITOR, 'customers.view'), false)
      assert.equal(hasPermission(Role.EDITOR, 'storeCredit.view'), false)
    })

    it('fails closed for an unrecognized role rather than throwing', () => {
      // @ts-expect-error deliberately exercising an unknown role at runtime
      assert.equal(hasPermission('NOT_A_REAL_ROLE', 'dashboard.view'), false)
    })
  })

  describe('custom roles', () => {
    it('hold only what they were given, never what is the owner\'s alone or unknown', () => {
      const permissions = cleanPermissions(['orders.view', 'orders.view', 'users.manage', 'accounting.reopen', 'made.up', 7])
      assert.deepEqual(permissions, ['orders.view'])
      assert.equal(hasPermission({ role: 'SUPPORT', permissions }, 'orders.view'), true)
      assert.equal(hasPermission({ role: 'SUPPORT', permissions }, 'customers.view'), false, 'the built-in role no longer counts')
      assert.equal(hasPermission({ role: 'SUPPORT', permissions: [] }, 'orders.view'), false)
      assert.equal(hasPermission({ role: 'CUSTOMER', permissions }, 'orders.view'), false)
    })
    it('the role screen offers every permission a role may hold, once', () => {
      const offered = [...EXTRA_PERMISSIONS, ...PERMISSION_AREAS.flatMap(a => { const { view, manage } = areaPermissions(a, ALL_PERMISSIONS); return [view, manage].filter(p => p !== null) })]
      assert.deepEqual([...offered].sort(), ALL_PERMISSIONS.filter(p => !OWNER_ONLY_PERMISSIONS.includes(p)).sort())
      for (const area of PERMISSION_AREAS) assert.ok(`perm.${area}` in en, area)
    })
  })
})
