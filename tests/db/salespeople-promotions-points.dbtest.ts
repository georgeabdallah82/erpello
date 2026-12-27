import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { readCustomer, createCustomer, updateCustomer } from '@/lib/customers'
import { messagesFor, translator } from '@/lib/i18n'
import { acceptQuote, saveOrder, sendDelivery } from '@/lib/orders-server'
import { changePoints, pointList, pointMoves, pointsOf, savePointRules } from '@/lib/points-server'
import { promosNow, promotionList, savePromotion } from '@/lib/promotions-server'
import { createCreditNote, createInvoice, creditable, voidInvoice } from '@/lib/receivables-server'
import { creditOf, handOver, saveSalesperson, sellerList, sellerPage, sellers, setCredit } from '@/lib/salespeople-server'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { adjustStock, type Unit } from '@/lib/stock'
import { priceSale, type Off } from '@/lib/till'
import { createReturn, createSale, openShift, receiptOf, returnable, savePin, saveRegister, setRate } from '@/lib/till-server'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, PIN = '4826'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true, tillPoints: true, pointsPerDollar: 10, pointsLeast: 100 } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
type Person = Parameters<typeof openShift>[0]
let made = 0
const person = async (...permissions: Permission[]): Promise<Person> => {
  const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@points.example`, role: 'SUPPORT', staffRoleId: role.id } })
  return { id: u.id, name: u.name, role: u.role, permissions } as Person
}
const cashier = () => person('pos.sell'), manager = async () => { const m = await person('pos.sell', 'pos.approve'); await savePin(m.id, PIN); return m }
const open = async (who: Person, usd = 0) => (await openShift(who, { clientRef: ref(), registerId: (await saveRegister(null, { name: `Register ${++made}`, locationId: 'shop' })).id, usd, lbp: 0 })).shift
const customer = async (name: string) => (await db.customer.create({ data: { name, code: `T-${++made}` } })).id
const make = async (stock = 0, more: object = {}): Promise<Unit> => {
  const sku = `C${++made}`, unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }
  if (stock) await adjustStock('x', { unit, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  return unit
}
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { ...u, locationId: 'shop' } }))?.quantity ?? 0
type More = Record<string, unknown> & { off?: Off; price?: number; usual?: number }
const cart = (u: Unit, quantity: number, { off, price = 1000, usual = price, ...more }: More = {}) => {
  const lines = [{ ...u, quantity, unitPrice: price, listPrice: usual, measure: 'PIECE', pack: null, vatBps: 1100, lowered: price < usual }], { total } = priceSale(lines, off ?? null, true)
  return { clientRef: ref(), rate: RATE, total, paid: { CASH: total }, lines, ...more }
}
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }

const seller = async (commission = 5, more: object = {}) => saveSalesperson(null, { name: `Seller ${++made}`, commission, ...more })
const all = ['2020-01-01', '2099-01-01'] as const, figures = async (id: string) => { const r = (await sellerList(...all)).find(p => p.id === id)!; return [r.sold, r.back, r.commission] }
const back = async (who: Person, sale: string, quantity: number, total: number, method = 'CASH', approval?: object) => createReturn(who, sale, { clientRef: ref(), reason: 'came back', method, rate: RATE, total, lines: [{ id: (await returnable(sale))!.lines[0].id, quantity, goods: true }], approval })
const invoice = (customerId: string, u: Unit, quantity: number, more: object = {}) => { const total = quantity * 1110; return companyToday().then(today => createInvoice('x', { clientRef: ref(), customerId, issuedOn: today, dueOn: today, locationId: 'shop', total, lines: [{ ...u, quantity, unitPrice: 1110, vat: true, pack: null, measure: 'PIECE' }], ...more })) }

describe('salespeople', () => {
  it('have what they sold without VAT, less what came back, and the commission of that moment', inA(async () => {
    const who = await cashier(), boss = await manager(), x = await make(20, { basePrice: 1110 }), p = await seller(5); await open(who)
    const { sale } = await createSale(who, cart(x, 2, { price: 1110, salespersonId: p.id })); assert.deepEqual(await figures(p.id), [2000, 0, 100])
    await saveSalesperson(p.id, { name: p.name, commission: 10 }); await back(who, sale.id, 1, 1110, 'CASH', { managerId: boss.id, pin: PIN }); assert.deepEqual(await figures(p.id), [2000, 1000, 50], 'the old commission stays on the old sale')
    const c = await customer('Billed'), { invoice: i } = await invoice(c, x, 3, { salespersonId: p.id }); assert.deepEqual(await figures(p.id), [5000, 1000, 350])
    const l = (await creditable(i.id))!.lines[0]; await createCreditNote('x', i.id, { clientRef: ref(), issuedOn: await companyToday(), reason: 'broken', total: 1110, lines: [{ id: l.id, quantity: 1, goods: true }] }); assert.deepEqual(await figures(p.id), [5000, 2000, 250])
    const { invoice: gone } = await invoice(c, x, 1, { salespersonId: p.id }); await voidInvoice('x', gone.id, 'a mistake'); assert.deepEqual(await figures(p.id), [5000, 2000, 250], 'a voided invoice counts for nothing')
    const page = (await sellerPage(p.id, ...all))!; assert.deepEqual(page.moves.map(m => m.net).sort((a, b) => a - b), [-1000, -1000, 2000, 3000]); assert.deepEqual((await sellerPage(p.id, '2020-01-01', '2020-02-01'))!.moves, [])
  }))
  it('names are used once, a sign-in belongs to one of them, and one who stopped is not chosen anew', inA(async () => {
    const who = await cashier(), x = await make(5), p = await seller(0, { userId: who.id }); await open(who)
    await assert.rejects(seller(0, { name: p.name.toUpperCase() }), key('people.err.taken')); await assert.rejects(seller(0, { userId: who.id }), key('people.err.user')); await assert.rejects(seller(101), key('people.err.commission')); await assert.rejects(seller(0, { name: ' ' }), key('people.err.name')); await assert.rejects(saveSalesperson('nobody', { name: 'Who' }), key('people.err.gone'))
    assert.equal((await sellers()).find(s => s.id === p.id)?.userId, who.id)
    const c = await createCustomer(readCustomer({ name: 'Of theirs', salespersonId: p.id }, 'LB'), { groups: true, lists: true }, false); await saveSalesperson(p.id, { name: p.name, userId: who.id, active: false })
    await updateCustomer(c.id, readCustomer({ name: 'Of theirs still', salespersonId: p.id }, 'LB'), { groups: true, lists: true }, false); await assert.rejects(createCustomer(readCustomer({ name: 'New', salespersonId: p.id }, 'LB'), { groups: true, lists: true }, false), key('people.err.off'))
    await assert.rejects(createSale(who, cart(x, 1, { salespersonId: p.id })), key('people.err.off')); await createSale(who, cart(x, 1, { salespersonId: p.id, customerId: c.id })); await assert.rejects(createSale(who, cart(x, 1, { salespersonId: 'nobody' })), key('people.err.gone'))
  }))
  it('an accepted quote, its order and the invoice of its delivery stay theirs', inA(async () => {
    const x = await make(5), c = await customer('Quoted'), p = await seller(20), today = await companyToday()
    const { order: q } = await saveOrder('x', 'QUOTE', { clientRef: ref(), customerId: c, locationId: 'shop', orderedOn: today, wantedOn: today, salespersonId: p.id, total: 2220, lines: [{ ...x, quantity: 2, unitPrice: 1110, vat: true, pack: null, measure: 'PIECE' }] }), { order } = await acceptQuote('x', q.id); assert.equal(order.salespersonId, p.id)
    await db.salesOrder.update({ where: { id: order.id }, data: { status: 'OPEN' } }); await saveSalesperson(p.id, { name: p.name, commission: 20, active: false })
    const line = await db.salesOrderLine.findFirstOrThrow({ where: { orderId: order.id } }), { invoice: made } = await sendDelivery('x', { orderId: order.id, clientRef: ref(), lines: [{ id: line.id, quantity: 2 }], now: true }); assert.equal((await creditOf({ invoiceId: made!.id }))?.salesperson.id, p.id); assert.deepEqual(await figures(p.id), [2000, 0, 400])
  }))
  it('a sale is put under someone else without changing the sale, and everything moves to another', inA(async () => {
    const who = await cashier(), x = await make(9, { basePrice: 1110 }), a = await seller(5), b = await seller(10), c = await customer('Moves'); await open(who); await db.customer.update({ where: { id: c }, data: { salespersonId: a.id } })
    const { sale } = await createSale(who, cart(x, 1, { price: 1110, salespersonId: a.id })), before = await db.order.findUniqueOrThrow({ where: { id: sale.id } })
    await setCredit({ orderId: sale.id, salespersonId: b.id }); assert.deepEqual([await figures(a.id), await figures(b.id)], [[0, 0, 0], [1000, 0, 100]]); assert.deepEqual(await db.order.findUniqueOrThrow({ where: { id: sale.id } }), before)
    assert.equal((await setCredit({ orderId: sale.id, salespersonId: b.id })).changed, false); await setCredit({ orderId: sale.id, salespersonId: null }); assert.equal(await creditOf({ orderId: sale.id }), null); await setCredit({ orderId: sale.id, salespersonId: a.id }); await assert.rejects(setCredit({ orderId: 'none', salespersonId: a.id }), key('till.err.noSale'))
    assert.deepEqual(await handOver({ from: a.id, to: b.id }), { from: a.name, to: b.name, customers: 1, orders: 0, sales: 0 }); assert.deepEqual(await figures(a.id), [1000, 0, 50], 'what was sold stays, unless asked')
    assert.equal((await handOver({ from: a.id, to: b.id, since: '2099-01-01' })).sales, 0); assert.equal((await handOver({ from: a.id, to: b.id, since: await companyToday() })).sales, 1); assert.deepEqual([await figures(a.id), await figures(b.id)], [[0, 0, 0], [1000, 0, 100]])
    await assert.rejects(handOver({ from: a.id, to: a.id }), key('people.err.two')); await saveSalesperson(a.id, { name: a.name, active: false }); await assert.rejects(handOver({ from: b.id, to: a.id }), key('people.err.off'))
  }))
})

describe('promotions', () => {
  const only = async (u: Unit, more: object = {}) => savePromotion(null, { name: `Offer ${++made}`, kind: 'PERCENT', percent: 20, products: [u.productId], ...more })
  // What the till sends when a promotion took `cut` off.
  const with_ = (u: Unit, quantity: number, cut: number, promo: { id: string } | null, more: More = {}) => { const data = cart(u, quantity, more), lines = data.lines.map(l => ({ ...l, cut })), { total } = priceSale(lines, more.off ?? null, true); return { ...data, total, paid: { CASH: total }, lines: lines.map(l => ({ ...l, promo: promo && { id: promo.id, cut } })) } }
  it('happen by themselves; a page that doesn’t know one yet is told, and nobody can make one up', inA(async () => {
    const who = await cashier(), x = await make(30), y = await make(5), p = await only(x); await open(who)
    const { sale } = await createSale(who, with_(x, 2, 400, p)), item = await db.orderItem.findFirstOrThrow({ where: { orderId: sale.id } }); assert.deepEqual([sale.grandTotal, sale.discountTotal, sale.approvedById, item.promotionId, item.promoName, item.promoOff, item.totalPrice], [1600, 0, null, p.id, p.name, 400, 1600])
    await assert.rejects(createSale(who, cart(x, 1)), key('invoices.err.changed')); await assert.rejects(createSale(who, with_(y, 1, 900, p)), key('invoices.err.changed'))
    const slip = (await receiptOf(sale.id, { t: translator(messagesFor('en')), locale: 'en' }))!; assert.ok(slip.lines[0].detail.includes(p.name))
    assert.deepEqual((await promotionList()).filter(r => r.id === p.id).map(r => [r.sales, r.given]), [[1, 400]])
    // A discount comes after it, and only the discount asks for a manager.
    await assert.rejects(createSale(who, with_(x, 1, 200, p, { off: { percent: 10 }, discount: { percent: 10 } })), key('till.err.discount'))
    // Turned off, it stops; what was sold keeps it.
    await savePromotion(p.id, { name: 'Other name', kind: 'PERCENT', percent: 50, products: [x.productId], active: false }); await createSale(who, cart(x, 1)); assert.equal((await db.orderItem.findUniqueOrThrow({ where: { id: item.id } })).promoName, p.name)
  }))
  it('buy two get one free, for a category; a return gives back what was paid', inA(async () => {
    const who = await cashier(), boss = await manager(), x = await make(9), group = await db.collection.create({ data: { name: `Group ${made}`, slug: `group-${made}` } }); await db.collectionProduct.create({ data: { productId: x.productId, collectionId: group.id } }); await open(who)
    const p = await savePromotion(null, { name: 'Three for two', kind: 'BUY_GET', percent: 100, buyCount: 2, getCount: 1, categories: [group.id] }); await createSale(who, cart(x, 2)); const { sale } = await createSale(who, with_(x, 3, 1000, p)); assert.equal(sale.grandTotal, 2000)
    await back(who, sale.id, 3, 2000, 'CASH', { managerId: boss.id, pin: PIN }); await savePromotion(p.id, { name: p.name, kind: 'BUY_GET', percent: 100, buyCount: 2, getCount: 1, categories: [group.id], active: false })
  }))
  it('a sale made without internet keeps what the till took off, and a manager is shown what is off', inA(async () => {
    const who = await cashier(), x = await make(9), p = await only(x), { id } = await open(who), offline = { offline: { madeAt: new Date(Date.now() - 1000).toISOString(), shiftId: id, vatBps: 1100, included: true, step: 1000 } }
    assert.equal((await createSale(who, { ...with_(x, 1, 200, p), ...offline })).checks.length, 0)
    const { sale, checks } = await createSale(who, { ...with_(x, 1, 300, p), ...offline }); assert.equal(sale.grandTotal, 700); assert.deepEqual(checks.map(c => c.what), ['promo']); assert.deepEqual((await createSale(who, { ...cart(x, 1), ...offline })).checks.map(c => c.what), ['promo'])
    await assert.rejects(createSale(who, { ...with_(x, 1, 200, { id: 'made-up' }), ...offline }), key('error.invalid')); await savePromotion(p.id, { name: p.name, kind: 'PERCENT', percent: 20, products: [x.productId], active: false })
  }))
  it('refuses one that makes no sense', inA(async () => {
    const x = await make(), no = (more: object, k: string) => assert.rejects(only(x, more), key(k), k); await no({ name: 'x' }, 'promos.err.name'); await no({ percent: 0 }, 'promos.err.percent'); await no({ percent: 101 }, 'promos.err.percent'); await no({ products: [] }, 'promos.err.items'); await no({ products: ['gone'] }, 'products.err.gone'); await no({ kind: 'BUY_GET', buyCount: 0, getCount: 1 }, 'promos.err.counts'); await no({ days: 0 }, 'promos.err.days'); await no({ fromMinute: 600, toMinute: 600 }, 'promos.err.hours'); await no({ startsOn: '2027-02-02', endsOn: '2027-02-01' }, 'coupons.err.days'); await assert.rejects(savePromotion('gone', { name: 'Some', kind: 'PERCENT', percent: 5, everything: true }), key('promos.err.gone'))
  }))
})

describe('loyalty points', () => {
  const pays = (u: Unit, quantity: number, customerId: string, points = 0, more: More = {}) => { const c = cart(u, quantity, { customerId, ...more }); return { ...c, paid: { ...(points ? { POINTS: points } : {}), ...(c.total - points ? { CASH: c.total - points } : {}) } } }
  it('are earned on what is paid, pay like money, and the books say what is owed; a second run posts nothing', inA(async () => {
    const who = await cashier(), x = await make(50), c = await customer('Loyal'); await open(who)
    assert.deepEqual(await diff(async () => { const { sale } = await createSale(who, pays(x, 5, c)); const slip = await receiptOf(sale.id, { t: translator(messagesFor('en')), locale: 'en' }); assert.deepEqual(slip!.paid.at(-1), ['Points earned', '500']) }), { cash: 5000, sales: -4505, tax: -495, loyalty: 500, points: -500, stock: -2000, cogs: 2000 })
    assert.equal(await pointsOf(db, c), 500)
    // Three dollars of it with points: nothing is earned on those, and the VAT stays on the whole sale.
    assert.deepEqual(await diff(() => createSale(who, pays(x, 1, c, 300))), { cash: 700, sales: -901, tax: -99, loyalty: 70, points: 230, stock: -400, cogs: 400 }); assert.equal(await pointsOf(db, c), 270)
    assert.deepEqual((await pointMoves(c)).map(m => [m.type, m.points]).sort(), [['EARNED', 500], ['EARNED', 70], ['USED', -300]]); const list = await pointList({ q: 'Loyal', page: 1, size: 9 }); assert.deepEqual(list.rows.map(r => [r.earned, r.used, r.left]), [[570, 300, 270]])
    const before = await db.pointEntry.count(); await createSale(who, pays(x, 1, '', 0, { customerId: null })); assert.equal(await db.pointEntry.count(), before, 'nobody named earns nothing')
  }))
  it('refuses more than there is, too few at once, no customer, and points that are off', inA(async () => {
    const who = await cashier(), x = await make(50), c = await customer('Few'); await open(who); await createSale(who, pays(x, 2, c))
    const no = (data: object, k: string) => assert.rejects(createSale(who, data as Record<string, unknown>), key(k), k); await no(pays(x, 1, c, 201), 'points.err.few'); await no(pays(x, 1, c, 99), 'points.err.fewest'); await no(pays(x, 1, '', 150, { customerId: null }), 'points.err.who')
    await savePointRules({ on: false, perDollar: 10, least: 100 }); await no(pays(x, 1, c, 150), 'points.err.off'); await createSale(who, pays(x, 1, c)); assert.equal(await pointsOf(db, c), 200, 'and none are earned'); await assert.rejects(changePoints('x', { customerId: c, clientRef: ref(), points: 5, reason: 'a gift' }), key('points.err.off')); await savePointRules({ on: true, perDollar: 10, least: 100 })
    for (const [bad, k] of [[{ perDollar: 0, least: 1 }, 'points.err.rate'], [{ perDollar: 51, least: 1 }, 'points.err.rate'], [{ perDollar: 1, least: 0 }, 'points.err.least']] as const) await assert.rejects(savePointRules(bad), key(k))
  }))
  it('two sales at once can’t use the same points, and the database itself never goes below nothing', inA(async () => {
    const [one, two] = [await cashier(), await cashier()], x = await make(50), c = await customer('Twice'); await open(one); await open(two); await createSale(one, pays(x, 5, c))
    const race = await Promise.allSettled([createSale(one, pays(x, 1, c, 500)), createSale(two, pays(x, 1, c, 500))]); assert.equal(race.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await pointsOf(db, c), 50)
    await assert.rejects(sql(`INSERT INTO "PointEntry" (id, "customerId", type, points, reason, "actorId") VALUES ('p-bad', '${c}', 'TAKEN', -51, 'too many', 'x')`), /fewer points/); await assert.rejects(sql(`UPDATE "PointEntry" SET points = 9999 WHERE "customerId" = '${c}'`), /cannot be changed/); await assert.rejects(sql(`DELETE FROM "PointEntry" WHERE "customerId" = '${c}'`), /cannot be changed/)
  }))
  it('a return takes back what the sale earned and gives back what was paid with points, never out as money', inA(async () => {
    const who = await cashier(), boss = await manager(), yes = { managerId: boss.id, pin: PIN }, x = await make(50), c = await customer('Returns'); await open(who); await changePoints('x', { customerId: c, clientRef: ref(), points: 300, reason: 'welcome' })
    const { sale } = await createSale(who, pays(x, 2, c, 300)); assert.equal(await pointsOf(db, c), 170)
    assert.deepEqual(await diff(() => back(who, sale.id, 1, 1000, 'CASH', yes)), { cash: -1000, refunds: 901, tax: 99, loyalty: -85, points: 85, stock: 400, cogs: -400 }); assert.equal(await pointsOf(db, c), 85)
    await back(who, sale.id, 1, 1000, 'CASH', yes); assert.equal(await pointsOf(db, c), 300, 'as it was before the sale'); assert.deepEqual((await db.tillPayment.findMany({ where: { return: { orderId: sale.id } } })).map(p => [p.method, p.amount]).sort(), [['CASH', -1000], ['CASH', -700], ['POINTS', -300]])
    // Earned points already spent are not taken below nothing.
    const d = await customer('Spent'), { sale: big } = await createSale(who, pays(x, 5, d)); await createSale(who, pays(x, 1, d, 500)); await back(who, big.id, 5, 5000, 'CASH', yes); assert.equal(await pointsOf(db, d), 0)
  }))
  it('are given and taken by hand with a reason, once each', inA(async () => {
    const c = await customer('Hand'), data = { customerId: c, clientRef: ref(), points: 250, reason: 'a prize' }; assert.deepEqual(await diff(async () => { await changePoints('x', data); assert.equal((await changePoints('x', data)).again, true) }), { loyalty: 250, points: -250 })
    await assert.rejects(changePoints('x', { ...data, clientRef: ref(), points: -251 }), key('points.err.few')); await changePoints('x', { ...data, clientRef: ref(), points: -50 }); assert.equal(await pointsOf(db, c), 200); await assert.rejects(changePoints('x', { ...data, clientRef: ref(), reason: '' }), key('receive.err.reason')); await assert.rejects(changePoints('x', { ...data, clientRef: ref(), points: 0 }), key('points.err.count'))
    const [entry] = await sql(`SELECT id FROM "PointEntry" WHERE "customerId" = '${c}' AND type = 'GIVEN'`) as { id: string }[]; assert.equal((await recordLinks([`points:${entry.id}`])).get(`points:${entry.id}`), `/admin/customers/${c}`)
  }))
})

it('company B reaches none of it', async () => {
  let ids = { p: '', promo: '', c: '', sale: '', x: '' }
  await runAsCompany(world.a, async () => { const who = await cashier(), x = await make(5), c = await customer('Only A'), p = await seller(5); await open(who); await changePoints('x', { customerId: c, clientRef: ref(), points: 100, reason: 'welcome' }); const { sale } = await createSale(who, cart(x, 1, { salespersonId: p.id })), promo = await savePromotion(null, { name: 'Only here', kind: 'PERCENT', percent: 5, products: [x.productId] }); ids = { p: p.id, promo: promo.id, c, sale: sale.id, x: x.productId } })
  await runAsCompany(world.b, async () => {
    assert.deepEqual([await sellers(), await sellerList(...all), await promosNow(), await promotionList(), (await pointList({ q: '', page: 1, size: 9 })).rows, await pointMoves(ids.c)], [[], [], [], [], [], []]); assert.equal(await sellerPage(ids.p, ...all), null); assert.equal(await creditOf({ orderId: ids.sale }), null); assert.equal(await pointsOf(db, ids.c), 0)
    const mine = await seller(1); await assert.rejects(setCredit({ orderId: ids.sale, salespersonId: mine.id }), key('till.err.noSale')); await assert.rejects(handOver({ from: ids.p, to: mine.id }), key('people.err.gone')); await assert.rejects(saveSalesperson(ids.p, { name: 'Taken' }), key('people.err.gone')); await assert.rejects(savePromotion(ids.promo, { name: 'Taken', kind: 'PERCENT', percent: 5, everything: true }), key('promos.err.gone')); await assert.rejects(savePromotion(null, { name: 'Theirs', kind: 'PERCENT', percent: 5, products: [ids.x] }), key('products.err.gone')); await assert.rejects(changePoints('x', { customerId: ids.c, clientRef: ref(), points: 5, reason: 'theirs' }), UserError)
  })
  await runAsCompany(world.a, async () => { assert.equal((await db.salesperson.findUniqueOrThrow({ where: { id: ids.p } })).name.startsWith('Seller'), true); assert.equal(await pointsOf(db, ids.c), 100) })
})
