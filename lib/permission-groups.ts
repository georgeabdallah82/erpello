import { OWNER_ONLY_PERMISSIONS, type Permission } from '@/lib/permissions'

// How permissions are shown when building a role: one line per area, with "See" and "Change" where they exist.
// Labels are perm.<area> and, for extras, perm.<permission> in lib/i18n.
export const PERMISSION_AREAS = ['orders', 'draftOrders', 'fulfillments', 'returns', 'orderEdits', 'pos', 'products', 'collections', 'metafields', 'media', 'inventory', 'stockValue', 'transfers', 'purchaseOrders', 'payables', 'receivables', 'accounting', 'payroll', 'staffTime', 'approvals',
  'customers', 'priceLists', 'customerSegments', 'customerTags', 'storeCredit', 'coupons', 'giftCards', 'promotions', 'loyalty', 'salespeople', 'dashboard', 'analytics', 'reports', 'activity', 'shipping', 'tax', 'settings', 'apiCredentials', 'notices', 'users'] as const
export type PermissionArea = typeof PERMISSION_AREAS[number]
export const EXTRA_PERMISSIONS = ['orders.refund', 'pos.discount', 'pos.approve', 'pos.rates'] as const satisfies readonly Permission[]
// The areas whose "do it" permission isn't called .manage.
const MANAGE: Partial<Record<PermissionArea, Permission>> = { pos: 'pos.sell', approvals: 'approvals.decide' }
export function areaPermissions(area: PermissionArea, all: readonly Permission[]) {
  const pick = (p: string) => (all.includes(p as Permission) && !OWNER_ONLY_PERMISSIONS.includes(p as Permission) ? p as Permission : null)
  return { view: pick(`${area}.view`), manage: MANAGE[area] ?? pick(`${area}.manage`) }
}
