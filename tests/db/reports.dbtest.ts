import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { shiftDays } from '@/lib/date-range'
import { messagesFor, translator } from '@/lib/i18n'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { createCreditNote, createInvoice, creditable, owingList, receivePayment, voidInvoice } from '@/lib/receivables-server'
import type { Cell, Report } from '@/lib/report'
import { reportSheet } from '@/lib/report'
import { OWED_VIEWS, owedReport } from '@/lib/reports/owed'
import { peopleReport } from '@/lib/reports/people'
import { priceReport } from '@/lib/reports/prices'
import { WAYS, keptNames, readSalesFilter, salesReport, type By, type Context, type SalesFilter } from '@/lib/reports/sales'
import { stockReport } from '@/lib/reports/stock'
import { saveSalesperson } from '@/lib/salespeople-server'
import { adjustStock, type Unit } from '@/lib/stock'
import { priceSale } from '@/lib/till'
import { createReturn, createSale, openShift, returnable, savePin, saveRegister, setRate } from '@/lib/till-server'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, PIN = '4826', t = translator(messagesFor('en')), ZONE = 'Asia/Beirut'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), inB = (work: () => Promise<void>) => () => runAsCompany(world.b, work), ref = () => crypto.randomUUID(), sql = (q: string) => admin(q, world.a.databaseUrl)
const part = { page: 1, size: 100 }, can = (...permissions: Permission[]): Context => ({ t, locale: 'en', zone: ZONE, user: { role: 'SUPPORT', permissions } }), OWNER = can('reports.view', 'stockValue.view', 'receivables.view', 'pos.sell', 'customers.view', 'products.view', 'priceLists.view')
let made = 0, today = ''
type Person = Parameters<typeof openShift>[0]
const person = async (...permissions: Permission[]): Promise<Person> => { const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@reports.example`, role: 'SUPPORT', staffRoleId: role.id } }); return { id: u.id, name: u.name, role: u.role, permissions } as Person }
const make = async (stock: number, more: object = {}): Promise<Unit & { name: string }> => { const sku = `R${++made}`, p = await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1110, costPrice: 400, status: 'ACTIVE', ...more })), unit = { productId: p.id, variantId: null }; if (stock) await adjustStock('x', { unit, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined }); return { ...unit, name: p.name } }
const sell = async (who: Person, u: Unit, quantity: number, more: object = {}) => { const { name: _, ...unit } = u as Unit & { name?: string }, lines = [{ ...unit, quantity, unitPrice: 1110, listPrice: 1110, measure: 'PIECE', pack: null, vatBps: 1100, lowered: false }], { total } = priceSale(lines, null, true); return (await createSale(who, { clientRef: ref(), rate: RATE, total, paid: { CASH: total }, lines, ...more })).sale }
const bill = async (customerId: string, u: Unit, quantity: number, more: object = {}) => (await createInvoice('x', { clientRef: ref(), customerId, issuedOn: today, dueOn: today, locationId: 'shop', total: quantity * 1110, lines: [{ productId: u.productId, variantId: u.variantId, quantity, unitPrice: 1110, vat: true, pack: null, measure: 'PIECE' }], ...more })).invoice
const filter = (more: Partial<SalesFilter> = {}): SalesFilter => ({ from: today, to: today, by: 'product', field: '', compare: '', keep: {}, ...more })
const sales = (more: Partial<SalesFilter> = {}, c = OWNER) => salesReport(filter(more), c, part)
// The value under a heading, for the row that starts with a name.
const at = (r: Report, row: Cell[] | null, label: string) => { const i = r.columns.findIndex(c => c.label === label); assert.ok(i >= 0, `no column ${label} in ${r.columns.map(c => c.label)}`); const c = row![i]; return c.sums ? c.sums.pieces : c.v }
const of = (r: Report, name: string, label: string) => { const row = r.rows.find(x => x[0].v === name); assert.ok(row, `no row ${name} in ${r.rows.map(x => x[0].v)}`); return at(r, row, label) }
const names = (r: Report) => r.rows.map(x => x[0].v)
const X: { soap: Unit & { name: string }; tea: Unit & { name: string }; ali: string; nour: string; seller: string; sale: string; invoice: string } = {} as never

describe('reports', () => {
  it('add up till sales, returns, invoices and credit notes without VAT, exactly as the books do', inA(async () => {
    today = await companyToday()
    const who = await person('pos.sell'), boss = await person('pos.sell', 'pos.approve'); await savePin(boss.id, PIN); await openShift(who, { clientRef: ref(), registerId: (await saveRegister(null, { name: 'Front', locationId: 'shop' })).id, usd: 0, lbp: 0 })
    X.soap = await make(50, { brand: 'Zed', productType: 'Bath' }); X.tea = await make(20, { costPrice: 600 }); X.ali = (await db.customer.create({ data: { name: 'Ali', code: 'C1', addresses: { create: { line1: 'x', city: 'Zahle', country: 'LB', isDefault: true } } } })).id; X.nour = (await db.customer.create({ data: { name: 'Nour', code: 'C2' } })).id; X.seller = (await saveSalesperson(null, { name: 'Sam', commission: 5 })).id
    X.sale = (await sell(who, X.soap, 5, { salespersonId: X.seller })).id
    await createReturn(who, X.sale, { clientRef: ref(), reason: 'came back', method: 'CASH', rate: RATE, total: 1110, lines: [{ id: (await returnable(X.sale))!.lines[0].id, quantity: 1, goods: true }], approval: { managerId: boss.id, pin: PIN } })
    X.invoice = (await bill(X.ali, X.soap, 3)).id; await bill(X.nour, X.tea, 2); await voidInvoice('x', (await bill(X.nour, X.tea, 7)).id, 'a mistake')
    await createCreditNote('x', X.invoice, { clientRef: ref(), issuedOn: today, reason: 'broken', total: 1110, lines: [{ id: (await creditable(X.invoice))!.lines[0].id, quantity: 1, goods: false }] })
    const r = await sales(); assert.deepEqual([of(r, X.soap.name, 'Quantity'), of(r, X.soap.name, 'Sold'), of(r, X.soap.name, 'Came back'), of(r, X.soap.name, 'Net sales'), of(r, X.soap.name, 'Cost'), of(r, X.soap.name, 'Profit')], [6, 8000, -2000, 6000, 2800, 3200], 'what did not go back on the shelf is still a cost')
    assert.deepEqual([at(r, r.total, 'Sales'), at(r, r.total, 'Net sales'), at(r, r.total, 'VAT'), at(r, r.total, 'Cost'), at(r, r.total, 'Profit %')], [3, 8000, 880, 4000, 50])
    await syncBooks(); const books = Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])); assert.equal(-(books.sales + (books.refunds ?? 0)), at(r, r.total, 'Net sales')); assert.equal(books.cogs, at(r, r.total, 'Cost')); assert.equal(-books.tax, at(r, r.total, 'VAT'))
  }))
  it('by anything add up to the same total, and a product in two categories counts once in it', inA(async () => {
    const [one, two] = [await db.collection.create({ data: { name: 'Care', slug: 'care' } }), await db.collection.create({ data: { name: 'Gifts', slug: 'gifts' } })]; for (const c of [one, two]) await db.collectionProduct.create({ data: { collectionId: c.id, productId: X.soap.productId } })
    for (const by of Object.keys(WAYS) as By[]) { const r = await sales({ by, compare: 'before' }); assert.equal(at(r, r.total, 'Net sales'), 8000, by); assert.equal(r.rows.reduce((n, x) => n + Number(at(r, x, 'Net sales')), 0), by === 'category' ? 14_000 : 8000, by); assert.ok(r.rows.every(x => x[0].v), by) }
    assert.deepEqual(names(await sales({ by: 'category' })).sort(), ['Care', 'Gifts', 'Not set']); assert.deepEqual(names(await sales({ by: 'town' })), ['Not set', 'Zahle']); assert.deepEqual(names(await sales({ by: 'customer' })), ['No name', 'Ali', 'Nour']); assert.equal(of(await sales({ by: 'seller' }), 'Sam', 'Net sales'), 4000); assert.equal(of(await sales({ by: 'channel' }), 'Till', 'Net sales'), 4000)
    assert.equal((await sales({ by: 'document' })).count, 5); const doc = (await sales({ by: 'document' })).rows.find(x => x[0].sub === 'Invoice')!; assert.match(doc[0].href!, /^\/admin\/invoices\//)
    const field = await db.metafieldDefinition.create({ data: { namespace: 'custom', key: 'smell', name: 'Smell' } }); await db.metafieldValue.create({ data: { definitionId: field.id, ownerType: 'PRODUCT', ownerId: X.soap.productId, value: 'Laurel' } }); const f = await salesReport(readSalesFilter({ by: `field:${field.id}`, from: today, to: today }, today), OWNER, part); assert.equal(of(f, 'Laurel', 'Net sales'), 6000)
  }))
  it('are kept to one customer, one category or whatever has none, and say so', inA(async () => {
    const care = (await db.collection.findUniqueOrThrow({ where: { slug: 'care' } })).id
    const total = async (keep: SalesFilter['keep']) => { const r = await sales({ keep }); return r.total && at(r, r.total, 'Net sales') }
    assert.equal(await total({ customer: X.ali }), 2000); assert.equal(await total({ category: care }), 6000); assert.equal(await total({ category: '-' }), 2000); assert.equal(await total({ customer: '-' }), 4000); assert.equal(await total({ category: care, channel: 'invoice' }), 2000); assert.equal(await total({ brand: 'zed' }), 6000); assert.equal(await total({ customer: 'nobody' }), null)
    assert.deepEqual((await keptNames(filter({ keep: { customer: X.ali, category: '-' } }), t)).map(k => k.name), ['Ali', 'Not set']); assert.deepEqual(readSalesFilter({ by: 'constructor', customer: ['x'], from: 'x' } as never, today).keep, {}); assert.equal(readSalesFilter({ by: 'constructor' }, today).by, 'day')
    const row = (await sales({ by: 'customer' })).rows.find(x => x[0].v === 'Ali')!; assert.match(row[0].href!, new RegExp(`by=product.*customer=${X.ali}`))
  }))
  it('compare with the days before, and keep who stopped buying in sight', inA(async () => {
    const past = shiftDays(today, -1), old = (await db.customer.create({ data: { name: 'Gone quiet', code: 'C3' } })).id; await bill(old, X.tea, 1, { issuedOn: past, dueOn: past })
    const r = await sales({ by: 'customer', compare: 'before' }), before = past.endsWith('-01') || today.endsWith('-01')
    if (!before) { assert.deepEqual([of(r, 'Gone quiet', 'Net sales'), of(r, 'Gone quiet', 'Before')], [0, 1000]); assert.equal(at(r, r.total, 'Before'), 1000); assert.equal(at(r, r.total, 'Change'), 700) }
    assert.equal((await sales({ by: 'customer' })).rows.some(x => x[0].v === 'Gone quiet'), false)
  }))
  it('show cost and profit only to who may see what things cost, and say when a cost is missing', inA(async () => {
    const seen = await sales({}, can('reports.view')); assert.deepEqual(seen.columns.map(c => c.label).filter(l => /Cost|Profit/.test(l)), []); assert.equal(seen.warn, undefined); assert.equal((await sales({ by: 'document' }, can('reports.view'))).rows.every(x => !x[0].href), true)
    const free = await make(0, { costPrice: '' }); await adjustStock('x', { unit: { productId: free.productId, variantId: null }, locationId: 'shop', kind: 'add', quantity: 2, reason: 'found', seen: undefined }); await bill(X.nour, free, 1)
    const r = await sales(); assert.match(r.warn!, /: 1\./); assert.equal((await sales({}, can('reports.view'))).warn, undefined); assert.match((await stockReport({ from: today, to: today, by: 'product', q: '', show: '' }, OWNER, part)).warn!, /: 1\./); assert.match((await peopleReport({ from: today, to: today, q: '', show: '' }, OWNER, part)).warn!, /: 1\./)
  }))
  it('of who owes agree with each other and with the page of who owes', inA(async () => {
    await receivePayment('x', { clientRef: ref(), customerId: X.nour, amount: 500, method: 'CASH' }); const owed = (await owingList(today)).reduce((n, o) => n + o.owed, 0)
    const [month, invoice, loose] = await Promise.all(OWED_VIEWS.map(view => owedReport({ view, q: '', late: false }, today, OWNER, part))); assert.equal(at(month, month.total, 'Owed to us'), owed); assert.equal(at(invoice, invoice.total, 'Left to pay'), owed)
    assert.equal(month.rows.reduce((n, x) => n + x.slice(2).reduce((m, c) => m + Number(c.v), 0), 0), owed, 'the months add up'); assert.equal(loose.count, 1); assert.equal(at(loose, loose.rows[0], 'Amount'), 500)
    const late = await owedReport({ view: 'invoice', q: '', late: true }, today, OWNER, part); assert.equal(late.count, 1); assert.equal(at(late, late.rows[0], 'Days late'), 1); assert.equal((await owedReport({ view: 'invoice', q: 'ali', late: false }, today, OWNER, part)).count, 1)
  }))
  it('show each customer on one line, with who bought nothing', inA(async () => {
    const f = { from: today, to: today, q: '', show: '' as const }, r = await peopleReport(f, OWNER, part), ali = r.rows.find(x => x[0].v === 'Ali')!; assert.deepEqual([at(r, ali, 'Town'), at(r, ali, 'Net sales'), at(r, ali, 'Owes now'), at(r, ali, 'Last sold')], ['Zahle', 2000, 2220, today])
    assert.deepEqual(names(await peopleReport({ ...f, show: 'quiet' }, OWNER, part)), ['Gone quiet']); assert.equal(at(r, r.rows.find(x => x[0].v === 'Nour')!, 'Paid'), 500); assert.equal((await peopleReport({ ...f, show: 'owes' }, can('reports.view'), part)).columns.some(c => c.label === 'Owes now'), false)
  }))
  it('of stock say what sells, what does not, and how long the rest lasts', inA(async () => {
    const still = await make(4), f = { from: today, to: today, by: 'product' as const, q: '', show: '' as const }, r = await stockReport(f, OWNER, part), soap = r.rows.find(x => x[0].v === X.soap.name)!
    assert.deepEqual([at(r, soap, 'In stock now'), at(r, soap, 'Quantity sold'), at(r, soap, 'Days left'), at(r, soap, 'Stock value')], [43, 6, 7, 17_200]); assert.deepEqual(names(await stockReport({ ...f, show: 'still' }, OWNER, part)), [still.name]); assert.ok(names(await stockReport({ ...f, show: 'soon' }, OWNER, part)).includes(X.soap.name))
    const c = await stockReport({ ...f, by: 'category' }, OWNER, part); assert.deepEqual([of(c, 'Care', 'Stock value'), of(c, 'Care', 'Quantity sold')], [17_200, 6]); assert.equal(at(c, c.total, 'Stock value'), at(r, r.total, 'Stock value'))
  }))
  it('of prices put every list side by side, and remember what a price was', inA(async () => {
    const [now] = [await priceReport({ view: 'now', q: X.soap.name }, OWNER, part)]; assert.equal(of(now, X.soap.name, 'Profit %'), 60, 'without the VAT in the price')
    const list = await db.priceList.create({ data: { name: 'Trade', discountBps: 1000 } }), f = { view: 'now' as const, q: X.soap.name }; assert.equal(of(await priceReport(f, OWNER, part), X.soap.name, 'Trade'), 999); await db.priceListItem.create({ data: { priceListId: list.id, productId: X.soap.productId, price: 900 } }); assert.equal(of(await priceReport(f, OWNER, part), X.soap.name, 'Trade'), 900)
    assert.equal((await priceReport(f, can('reports.view'), part)).columns.some(c => /Trade|Cost/.test(c.label)), false)
    await db.product.update({ where: { id: X.soap.productId }, data: { basePrice: 1110 } }); assert.equal((await priceReport({ view: 'changes', q: '' }, OWNER, part)).count, 0, 'the same price is no change'); await db.product.update({ where: { id: X.soap.productId }, data: { basePrice: 1200 } })
    const r = await priceReport({ view: 'changes', q: '' }, OWNER, part); assert.deepEqual([at(r, r.rows[0], 'Before'), at(r, r.rows[0], 'After'), at(r, r.rows[0], 'Difference')], [1110, 1200, 90]); await assert.rejects(sql(`UPDATE "ProductPriceChange" SET "newPrice" = 1`), /never changed/)
  }))
  it('keep each page to its rows, and put the same figures in the file', inA(async () => {
    const [one, two] = [await salesReport(filter({ by: 'document' }), OWNER, { page: 1, size: 2 }), await salesReport(filter({ by: 'document' }), OWNER, { page: 2, size: 2 })]; assert.equal(one.pages, 3); assert.equal(one.rows.length, 2); assert.deepEqual(one.total, two.total); assert.notDeepEqual(names(one), names(two))
    const sheet = reportSheet('Sales', await sales(), t); assert.equal(sheet.rows.at(-1)![0], 'Total'); assert.equal(sheet.rows[1][sheet.rows[0].indexOf('Net sales')], 60)
  }))
  it('of company B show nothing of company A, whatever is asked for', inB(async () => {
    const everything = { from: '2020-01-01', to: '2099-01-01' }
    for (const by of Object.keys(WAYS) as By[]) assert.equal((await sales({ ...everything, by })).count, 0, by)
    assert.equal((await sales({ ...everything, keep: { customer: X.ali } })).count, 0); assert.deepEqual((await keptNames(filter({ keep: { customer: X.ali, product: X.soap.productId, seller: X.seller } }), t)).map(k => k.name), ['No longer there', 'No longer there', 'No longer there'])
    for (const view of OWED_VIEWS) assert.equal((await owedReport({ view, q: '', late: false }, today, OWNER, part)).count, 0); assert.equal((await peopleReport({ ...everything, q: '', show: '' }, OWNER, part)).count, 0); for (const by of ['product', 'category'] as const) assert.equal((await stockReport({ ...everything, by, q: '', show: '' }, OWNER, part)).count, 0); for (const view of ['now', 'changes'] as const) assert.equal((await priceReport({ view, q: '' }, OWNER, part)).count, 0)
  }))
})
