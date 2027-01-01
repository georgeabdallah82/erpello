import type { MessageKey } from '@/lib/i18n'
import { under, type FeatureId } from '@/lib/features'
import type { Permission } from '@/lib/permissions'

// The menu: the apps on the home page, and the pages of each. Every page is listed once here, so the apps, the bar, the search
// and the page title agree. An item
// shows when the person has its permission ('staff' = everyone; `own` = their own account, so not whoever runs Erpello), an area when it has at least one item. Only pages that
// work are listed. `and`: a second permission the page asks for.
export type MenuItem = { href: string; label: MessageKey; permission: Permission | 'staff'; icon: string; and?: Permission; own?: true; also?: string[] }
export type MenuArea = { id: string; label: MessageKey; icon: string; groups: { label?: MessageKey; items: MenuItem[] }[] }

export const MENU: MenuArea[] = [
  { id: 'home', label: 'area.home', icon: 'home', groups: [
    { items: [{ href: '/admin', label: 'page.home', permission: 'staff', icon: 'home' }] },
    { label: 'group.you', items: [{ href: '/admin/profile', label: 'page.profile', permission: 'staff', icon: 'user', own: true }] },
  ] },
  { id: 'pos', label: 'area.pos', icon: 'till', groups: [{ items: [
    { href: '/admin/till', label: 'page.till', permission: 'pos.sell', icon: 'till' },
    { href: '/admin/till/sales', label: 'page.tillSales', permission: 'pos.sell', icon: 'tillSales' },
    { href: '/admin/till/shifts', label: 'page.tillShifts', permission: 'pos.sell', icon: 'tillShifts' },
    { href: '/admin/settings/discount-reasons', label: 'page.discount-reasons', permission: 'pos.approve', and: 'settings.view', icon: 'reasons' },
    { href: '/admin/till/screen', label: 'page.tillScreen', permission: 'pos.approve', icon: 'tillScreen' },
    { href: '/admin/till/setup', label: 'page.tillSetup', permission: 'pos.approve', icon: 'tillSetup' },
  ] }] },
  { id: 'offers', label: 'area.offers', icon: 'promotions', groups: [{ items: [
    { href: '/admin/promotions', label: 'page.promotions', permission: 'promotions.view', icon: 'promotions' },
    { href: '/admin/points', label: 'page.points', permission: 'loyalty.view', icon: 'points' },
    { href: '/admin/coupons', label: 'page.coupons', permission: 'coupons.view', icon: 'coupons' },
    { href: '/admin/gift-cards', label: 'page.giftCards', permission: 'giftCards.view', icon: 'giftCards' },
  ] }] },
  { id: 'orders', label: 'page.orders', icon: 'orders', groups: [{ items: [
    { href: '/admin/orders', label: 'page.orders', permission: 'orders.view', icon: 'orders' },
    { href: '/admin/quotes', label: 'page.quotes', permission: 'orders.view', icon: 'quotes' },
    { href: '/admin/deliveries', label: 'page.deliveries', permission: 'fulfillments.view', icon: 'deliveries' },
    { href: '/admin/returns', label: 'page.returns', permission: 'returns.view', icon: 'returns' },
    { href: '/admin/drivers', label: 'page.drivers', permission: 'fulfillments.view', icon: 'drivers' },
    { href: '/admin/settings/delivery-types', label: 'page.delivery-types', permission: 'orders.view', and: 'settings.view', icon: 'deliveryTypes' },
  ] }] },
  { id: 'invoices', label: 'page.invoices', icon: 'invoices', groups: [{ items: [
    { href: '/admin/invoices', label: 'page.invoices', permission: 'receivables.view', icon: 'invoices', also: ['/admin/credit-notes', '/admin/receipts'] },
    { href: '/admin/debit-notes', label: 'page.debits', permission: 'receivables.view', icon: 'debits' },
    { href: '/admin/receivables', label: 'page.receivables', permission: 'receivables.view', icon: 'receivables' },
  ] }] },
  { id: 'customers', label: 'page.customers', icon: 'customers', groups: [{ items: [
    { href: '/admin/customers', label: 'page.customers', permission: 'customers.view', icon: 'customers' },
    { href: '/admin/price-lists', label: 'page.priceLists', permission: 'priceLists.view', icon: 'priceLists' },
    { href: '/admin/salespeople', label: 'page.salespeople', permission: 'salespeople.view', icon: 'salespeople' },
  ] }] },
  { id: 'products', label: 'page.products', icon: 'prices', groups: [{ items: [
    { href: '/admin/products', label: 'page.products', permission: 'products.view', icon: 'stock' },
    { href: '/admin/categories', label: 'page.categories', permission: 'collections.view', icon: 'categories' },
    { href: '/admin/option-lists', label: 'page.optionLists', permission: 'products.view', icon: 'optionLists' },
    { href: '/admin/products/prices', label: 'page.prices', permission: 'products.manage', icon: 'prices' },
    { href: '/admin/products/import', label: 'page.import', permission: 'products.manage', icon: 'import' },
    { href: '/admin/custom-fields', label: 'page.fields', permission: 'metafields.view', icon: 'fields' },
  ] }] },
  { id: 'stock', label: 'area.stock', icon: 'levels', groups: [{ items: [
    { href: '/admin/stock', label: 'page.stock', permission: 'inventory.view', icon: 'levels' },
    { href: '/admin/transfers', label: 'page.transfers', permission: 'transfers.view', icon: 'transfers' },
    { href: '/admin/stock-takes', label: 'page.takes', permission: 'inventory.view', icon: 'takes' },
    { href: '/admin/batches', label: 'page.batches', permission: 'inventory.view', icon: 'batches' },
    { href: '/admin/serials', label: 'page.serials', permission: 'inventory.view', icon: 'serials' },
    { href: '/admin/labels', label: 'page.labels', permission: 'inventory.view', icon: 'labels' },
    { href: '/admin/stock-value', label: 'page.stockValue', permission: 'stockValue.view', icon: 'stockValue' },
    { href: '/admin/locations', label: 'page.locations', permission: 'inventory.view', icon: 'locations' },
  ] }] },
  { id: 'buying', label: 'area.buying', icon: 'purchases', groups: [{ items: [
    { href: '/admin/purchase-orders', label: 'page.purchases', permission: 'purchaseOrders.view', icon: 'purchases' },
    { href: '/admin/reorder', label: 'page.reorder', permission: 'purchaseOrders.view', icon: 'reorder' },
    { href: '/admin/suppliers', label: 'page.suppliers', permission: 'purchaseOrders.view', icon: 'suppliers' },
  ] }] },
  { id: 'bills', label: 'area.bills', icon: 'bills', groups: [{ items: [
    { href: '/admin/bills', label: 'page.bills', permission: 'payables.view', icon: 'bills' },
    { href: '/admin/supplier-debit-notes', label: 'page.supplierDebits', permission: 'payables.view', icon: 'debits' },
    { href: '/admin/payables', label: 'page.owed', permission: 'payables.view', icon: 'owed' },
  ] }] },
  { id: 'books', label: 'group.books', icon: 'books', groups: [{ items: [
    { href: '/admin/books', label: 'page.books', permission: 'accounting.view', icon: 'books' },
    { href: '/admin/books/entries', label: 'page.entries', permission: 'accounting.view', icon: 'entries' },
  ] }] },
  { id: 'reports', label: 'perm.reports', icon: 'reports', groups: [{ items: [
    { href: '/admin/reports', label: 'page.reports', permission: 'reports.view', icon: 'reports' },
    { href: '/admin/reports/sales', label: 'page.reportSales', permission: 'reports.view', icon: 'reportSales' },
    { href: '/admin/reports/customers', label: 'page.customers', permission: 'reports.view', icon: 'customers' },
    { href: '/admin/reports/owed', label: 'page.receivables', permission: 'reports.view', and: 'receivables.view', icon: 'receivables' },
    { href: '/admin/reports/stock', label: 'area.stock', permission: 'reports.view', and: 'stockValue.view', icon: 'levels' },
    { href: '/admin/reports/prices', label: 'page.reportPrices', permission: 'reports.view', icon: 'prices' },
  ] }] },
  { id: 'settings', label: 'area.settings', icon: 'settings', groups: [{ items: [
    { href: '/admin/settings', label: 'page.company', permission: 'settings.view', icon: 'company' },
    { href: '/admin/settings/taxes', label: 'page.taxes', permission: 'settings.view', icon: 'taxes' },
    { href: '/admin/settings/fees', label: 'page.fees', permission: 'settings.view', icon: 'fees' },
    { href: '/admin/settings/papers', label: 'page.papers', permission: 'settings.view', icon: 'papers' },
    { href: '/admin/settings/online-payment', label: 'page.onlinePayment', permission: 'receivables.manage', icon: 'cards' },
    { href: '/admin/users', label: 'page.users', permission: 'users.view', icon: 'users' },
    { href: '/admin/activity', label: 'page.activity', permission: 'activity.view', icon: 'activity' },
    { href: '/admin/health', label: 'page.health', permission: 'settings.view', icon: 'health' },
  ] }] },
]
// What people make most, a click away on every page.
export const CREATE: MenuItem[] = [
  { href: '/admin/till', label: 'page.till', permission: 'pos.sell', icon: 'till' },
  { href: '/admin/orders/new', label: 'orders.add', permission: 'orders.manage', icon: 'orders' },
  { href: '/admin/quotes/new', label: 'quotes.add', permission: 'orders.manage', icon: 'quotes' },
  { href: '/admin/invoices/new', label: 'invoices.add', permission: 'receivables.manage', icon: 'invoices' },
  { href: '/admin/products/new', label: 'products.add', permission: 'products.manage', icon: 'stock' },
  { href: '/admin/purchase-orders/new', label: 'purchases.add', permission: 'purchaseOrders.manage', icon: 'purchases' },
  { href: '/admin/bills/new', label: 'bills.add', permission: 'payables.manage', icon: 'bills' },
  { href: '/admin/transfers/new', label: 'transfers.add', permission: 'transfers.manage', icon: 'transfers' },
]
export const itemsOf = (area: MenuArea) => area.groups.flatMap(g => g.items)
export function visibleMenu(can: (p: Permission) => boolean, operator = false, closed: readonly FeatureId[] = []): MenuArea[] {
  return MENU.map(area => ({ ...area, groups: area.groups.map(g => ({ ...g, items: g.items.filter(i => !under(i.href, closed)).filter(i => i.own ? !operator : i.permission === 'staff' || (can(i.permission) && (!i.and || can(i.and)))) })).filter(g => g.items.length) })).filter(area => area.groups.length)
}
// The most specific page for an address, and its area. `also`: pages that belong with it and have no list of their own.
export function locate(menu: MenuArea[], pathname: string) {
  let best: { area: MenuArea; item: MenuItem } | null = null
  for (const area of menu) for (const item of itemsOf(area)) {
    const on = pathname === item.href || (item.href !== '/admin' && pathname.startsWith(`${item.href}/`)) || item.also?.some(a => pathname.startsWith(`${a}/`))
    if (on && (!best || item.href.length > best.item.href.length)) best = { area, item }
  }
  return best
}
