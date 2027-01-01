import { MODULE_IDS, withinModules, type ModuleId } from '@/lib/modules'
import type { Permission } from '@/lib/permissions'
import { userError } from '@/lib/user-error'

// The parts of a module, each turned on or off for one client by the super admin. What is off is closed in three places at once:
// its permissions are taken away like a module's (lib/auth.ts), its pages and API answer nobody there (`paths`, checked in the same
// place), and what it does by itself at the till stops (`hasFeature`, lib/company/features.ts). Nothing is deleted: turned on again,
// everything is where it was. The company's database only keeps what is OFF, so a new part is on until someone turns it off.
// See docs/decisions/033-features.md.
type Feature = { module: ModuleId | 'base'; permissions?: Permission[]; paths?: string[]; needs?: string }
const LIST = {
  sizes: { module: 'base', paths: ['/admin/option-lists', '/api/admin/option-lists'] },
  customFields: { module: 'base', permissions: ['metafields.view', 'metafields.manage'] },
  bulkPrices: { module: 'base', paths: ['/admin/products/prices', '/api/admin/products/prices'] },
  importExport: { module: 'base', paths: ['/admin/products/import', '/api/admin/products/import', '/api/admin/products/export'] },
  fees: { module: 'base', paths: ['/admin/settings/fees', '/api/admin/lists/fees'] },
  transfers: { module: 'stock', permissions: ['transfers.view', 'transfers.manage'] },
  stockTakes: { module: 'stock', paths: ['/admin/stock-takes', '/api/admin/stock-takes'] },
  batches: { module: 'stock', paths: ['/admin/batches', '/api/admin/batches'] },
  serials: { module: 'stock', paths: ['/admin/serials', '/api/admin/serials'] },
  labels: { module: 'stock', paths: ['/admin/labels', '/api/admin/labels'] },
  shelfLabels: { module: 'stock', needs: 'labels' },
  stockValue: { module: 'stock', permissions: ['stockValue.view'] },
  reorder: { module: 'buying', paths: ['/admin/reorder'] },
  supplierDebits: { module: 'buying', paths: ['/admin/supplier-debit-notes'] },
  orders: { module: 'selling', permissions: ['orders.view', 'orders.manage', 'fulfillments.view', 'fulfillments.manage', 'returns.view', 'returns.manage'], paths: ['/admin/orders', '/api/admin/orders'] },
  quotes: { module: 'selling', needs: 'orders', paths: ['/admin/quotes'] },
  drivers: { module: 'selling', needs: 'orders', paths: ['/admin/drivers', '/api/admin/drivers'] },
  deliveryTypes: { module: 'selling', needs: 'orders', paths: ['/admin/settings/delivery-types', '/api/admin/lists/delivery-types'] },
  invoices: { module: 'selling', permissions: ['receivables.view', 'receivables.manage'] },
  debitNotes: { module: 'selling', needs: 'invoices', paths: ['/admin/debit-notes'] },
  onlinePayment: { module: 'selling', needs: 'invoices', paths: ['/admin/settings/online-payment', '/api/admin/online-payment'] },
  priceLists: { module: 'selling', permissions: ['priceLists.view', 'priceLists.manage'] },
  salespeople: { module: 'selling', permissions: ['salespeople.view', 'salespeople.manage'] },
  reports: { module: 'selling', permissions: ['reports.view'] },
  promotions: { module: 'till', permissions: ['promotions.view', 'promotions.manage'] },
  points: { module: 'till', permissions: ['loyalty.view', 'loyalty.manage'] },
  coupons: { module: 'till', permissions: ['coupons.view', 'coupons.manage'] },
  giftCards: { module: 'till', permissions: ['giftCards.view', 'giftCards.manage'], paths: ['/api/admin/till/gift-cards'] },
  discountReasons: { module: 'till', paths: ['/admin/settings/discount-reasons', '/api/admin/lists/discount-reasons'] },
  scale: { module: 'till', paths: ['/api/admin/till/scale'] },
  quickAdd: { module: 'till' },
  exchange: { module: 'till', paths: ['/api/admin/till/exchange'] },
  giftReceipts: { module: 'till' },
  tillScreen: { module: 'till', paths: ['/admin/till/screen', '/api/admin/till/screen'] },
} as const satisfies Record<string, Feature>
export type FeatureId = keyof typeof LIST
export const FEATURES: Record<FeatureId, Feature> = LIST
export const FEATURE_IDS = Object.keys(LIST) as FeatureId[]
export const featuresOf = (module: ModuleId | 'base') => FEATURE_IDS.filter(f => FEATURES[f].module === module)
// What one company has: its modules, less the parts that were turned off.
export type Bought = { modules: readonly ModuleId[]; off: readonly FeatureId[] }

// Read from the database: a name this version doesn't know turns nothing off.
export const knownFeatures = (stored: unknown): FeatureId[] => FEATURE_IDS.filter(id => Array.isArray(stored) && stored.includes(id))
// Sent by the super admin's page.
export function readOff(input: unknown): FeatureId[] {
  const off = knownFeatures(input)
  if (!Array.isArray(input) || off.length !== input.length) throw userError('error.invalid')
  return off
}
// Everything that doesn't work there: turned off, in a module they don't have, or in need of something closed.
export function closedFeatures({ modules, off }: Bought): FeatureId[] {
  const closed = new Set(FEATURE_IDS.filter(id => off.includes(id) || (FEATURES[id].module !== 'base' && !modules.includes(FEATURES[id].module as ModuleId))))
  for (const id of FEATURE_IDS) if (closed.has(FEATURES[id].needs as FeatureId)) closed.add(id)
  return FEATURE_IDS.filter(id => closed.has(id))
}
export function withinBought(permissions: Permission[], bought: Bought): Permission[] {
  const gone = new Set(closedFeatures(bought).flatMap(id => FEATURES[id].permissions ?? []))
  return withinModules(permissions, bought.modules).filter(p => !gone.has(p))
}
// An address as the pages and the API know it, however it was written.
const plain = (path: string) => { try { return decodeURIComponent(path).replace(/\/+/g, '/') } catch { return '' } }
export const under = (path: string, features: readonly FeatureId[]) => { const at = plain(path); return at === '' || features.some(id => FEATURES[id].paths?.some(p => at === p || at.startsWith(`${p}/`))) }
// A page of the menu the client hasn't got: only the super admin sees it there.
export const isBought = (item: { href: string; permission: Permission | 'staff' }, bought: Bought) => (item.permission === 'staff' || withinBought([item.permission], bought).length > 0) && !under(item.href, closedFeatures(bought))
// Turning one on brings what it needs.
export function toggleFeature(off: readonly FeatureId[], id: FeatureId, on: boolean): FeatureId[] {
  return FEATURE_IDS.filter(f => on ? off.includes(f) && f !== id && f !== FEATURES[id].needs : off.includes(f) || f === id || FEATURES[f].needs === id)
}

// A start for each kind of business. It only fills in the boxes: any of them can be changed before saving, and after.
const without = (...off: FeatureId[]) => off, ALL = [...MODULE_IDS]
const SHOP: ModuleId[] = ['stock', 'buying', 'selling', 'till'], COUNTER = without('orders', 'quotes', 'drivers', 'deliveryTypes', 'debitNotes', 'onlinePayment', 'salespeople')
export const BUSINESSES = {
  everything: { modules: ALL, off: [] },
  supermarket: { modules: SHOP, off: [...COUNTER, ...without('sizes', 'customFields', 'serials', 'priceLists', 'giftReceipts')] },
  thrift: { modules: SHOP, off: [...COUNTER, ...without('invoices', 'batches', 'serials', 'priceLists', 'reorder', 'supplierDebits', 'transfers', 'fees', 'bulkPrices', 'scale', 'shelfLabels')] },
  gifts: { modules: SHOP, off: [...COUNTER, ...without('batches', 'serials', 'priceLists', 'supplierDebits', 'scale')] },
  clothing: { modules: SHOP, off: without('batches', 'serials', 'quotes', 'drivers', 'deliveryTypes', 'debitNotes', 'onlinePayment', 'priceLists', 'scale', 'shelfLabels') },
  electronics: { modules: SHOP, off: without('batches', 'drivers', 'deliveryTypes', 'scale') },
  wholesale: { modules: ['stock', 'buying', 'selling'], off: without('sizes', 'fees') },
} satisfies Record<string, { modules: ModuleId[]; off: FeatureId[] }>
export type BusinessId = keyof typeof BUSINESSES
export const BUSINESS_IDS = Object.keys(BUSINESSES) as BusinessId[]
