import type { Permission } from '@/lib/permissions'
import { userError } from '@/lib/user-error'

// What a client can buy. A module is a set of permissions: without it nobody there has them, the client's own admin
// included (the super admin does, see lib/auth.ts), so its pages, buttons, API and menu entries are all closed by the checks they already make.
// A permission in no module is part of every client's Erpello (products, people, settings), or its module isn't built yet.
// A new module is listed here when it works, and a client gets it when the super admin turns it on.
export const MODULE_IDS = ['stock', 'buying', 'selling', 'till', 'accounting'] as const
export type ModuleId = typeof MODULE_IDS[number]
export const MODULES: Record<ModuleId, { needs: ModuleId[]; permissions: Permission[] }> = {
  stock: { needs: [], permissions: ['inventory.view', 'inventory.manage', 'stockValue.view', 'transfers.view', 'transfers.manage'] },
  buying: { needs: ['stock'], permissions: ['purchaseOrders.view', 'purchaseOrders.manage', 'payables.view', 'payables.manage'] },
  // Customers, their prices, quotes, orders, deliveries, invoices, what they owe, and the reports on all of it.
  selling: { needs: ['stock'], permissions: ['orders.view', 'orders.manage', 'fulfillments.view', 'fulfillments.manage', 'returns.view', 'returns.manage', 'receivables.view', 'receivables.manage', 'customers.view', 'customers.manage', 'customerTags.view', 'customerTags.manage', 'priceLists.view', 'priceLists.manage', 'salespeople.view', 'salespeople.manage', 'reports.view'] },
  // Selling at the counter. Customers and what they owe come with Selling.
  till: { needs: ['stock', 'selling'], permissions: ['pos.sell', 'pos.discount', 'pos.approve', 'pos.rates', 'coupons.view', 'coupons.manage', 'giftCards.view', 'giftCards.manage', 'promotions.view', 'promotions.manage', 'loyalty.view', 'loyalty.manage'] },
  // The books are kept for every company, so whoever gets this later finds them complete.
  accounting: { needs: [], permissions: ['accounting.view', 'accounting.manage', 'accounting.reopen'] },
}

// Read from the database: a name this version doesn't know gives nothing.
export const knownModules = (stored: unknown): ModuleId[] => MODULE_IDS.filter(id => Array.isArray(stored) && stored.includes(id))
// Sent by the super admin's page.
export function readModules(input: unknown): ModuleId[] {
  const chosen = knownModules(input)
  if (!Array.isArray(input) || chosen.length !== input.length || chosen.some(id => MODULES[id].needs.some(n => !chosen.includes(n)))) throw userError('error.invalid')
  return chosen
}
export function withinModules(permissions: Permission[], modules: readonly ModuleId[]): Permission[] {
  const closed = new Set(MODULE_IDS.filter(id => !modules.includes(id)).flatMap(id => MODULES[id].permissions))
  return permissions.filter(p => !closed.has(p))
}
// A page the client hasn't bought: only the super admin sees it there.
export const isBought = (permission: Permission | 'staff', modules: readonly ModuleId[]) => permission === 'staff' || withinModules([permission], modules).length > 0
// Turning one on brings what it needs; turning one off takes what needs it.
export function toggleModule(modules: readonly ModuleId[], id: ModuleId, on: boolean): ModuleId[] {
  return MODULE_IDS.filter(m => on ? modules.includes(m) || m === id || MODULES[id].needs.includes(m) : modules.includes(m) && m !== id && !MODULES[m].needs.includes(id))
}
