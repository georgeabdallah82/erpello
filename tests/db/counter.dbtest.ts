import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { gtinCheckDigit } from '@/lib/barcode-codes'
import { saveCoupon } from '@/lib/codes-server'
import { runAsCompany } from '@/lib/company/current'
import type { Company } from '@/lib/control/companies'
import type { FeatureId } from '@/lib/features'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { adjustStock, type Unit } from '@/lib/stock'
import { quickItem } from '@/lib/till-quick'
import { createReturn, createSale, drawer, openShift, receiptOf, savePin, saveRegister, saveScale, setRate, tillItems, tradeOf } from '@/lib/till-server'
import { translator } from '@/lib/i18n'
import { en } from '@/lib/i18n/en'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, PIN = '4826'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true, tillCodes: true, tillPoints: true, pointsPerDollar: 1, tillReturn: 100_000 } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const without = (...off: FeatureId[]): Company => ({ ...world.a, off })
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
type Person = Parameters<typeof quickItem>[0]
let made = 0
const person = async (...permissions: Permission[]): Promise<Person> => {
  const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@counter.example`, role: 'SUPPORT', staffRoleId: role.id } })
  return { id: u.id, name: u.name, role: u.role, permissions } as unknown as Person
}
const cashier = async (...more: Permission[]) => { const who = await person('pos.sell', ...more), { shift } = await openShift(who, { clientRef: ref(), registerId: (await saveRegister(null, { name: `Register ${++made}`, locationId: 'shop' })).id, usd: 5000, lbp: 0 }); return { who, shift } }
const make = async (price = 1000, stock = 10, more: object = {}): Promise<Unit & { price: number }> => {
  const sku = `N${++made}`, unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: price, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }
  if (stock) await adjustStock('x', { unit: { ...unit, measure: (more as { measure?: 'KG' }).measure }, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  return { ...unit, price }
}
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { productId: u.productId, locationId: 'shop' } }))?.quantity ?? 0
const cart = (u: Unit & { price: number }, quantity: number, more: object = {}) => ({ clientRef: ref(), rate: RATE, total: u.price * quantity, paid: { CASH: u.price * quantity }, lines: [{ productId: u.productId, variantId: null, quantity, unitPrice: u.price, measure: 'PIECE', pack: null, lowered: false }], ...more })
const lineOf = async (orderId: string) => (await db.orderItem.findFirstOrThrow({ where: { orderId } })).id
const trade = async (saleId: string, quantity: number, total: number, more: object = {}) => ({ exchange: { saleId, total, reason: 'Exchanged', method: 'CASH', rate: RATE, lines: [{ id: await lineOf(saleId), quantity, goods: true }], ...more } })
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }

describe('an exchange in one step', () => {
  it('a dearer item: the first comes back, the rest is paid, and the books and the drawer agree', inA(async () => {
    const { who, shift } = await cashier(), a = await make(1000), b = await make(1500), { sale: first } = await createSale(who, cart(a, 2)), before = await books(), was = await drawer(db, shift)
    const input = cart(b, 1, { paid: { CASH: 500 }, ...await trade(first.id, 1, 1000) }), { sale, back } = await createSale(who, input)
    assert.deepEqual([await onHand(a), await onHand(b), back!.refundAmount, back!.exchangeOrderId], [9, 9, 1000, sale.id])
    assert.deepEqual((await db.tillPayment.findMany({ where: { OR: [{ orderId: sale.id }, { returnId: back!.id }] }, orderBy: { amount: 'asc' } })).map(p => [p.method, p.amount]), [['EXCHANGE', -1000], ['CASH', 500], ['EXCHANGE', 1000]])
    const now = await drawer(db, shift); assert.equal(now.usd - was.usd, 500); assert.equal(now.lbp, was.lbp)
    const after = await books(), moved = (k: string) => after[k] - before[k]; assert.deepEqual([moved('cash'), moved('credit'), moved('tax'), moved('sales'), moved('refunds')], [500, 0, -(149 - 99), -(1500 - 149), 1000 - 99]); assert.equal((await syncBooks()).entries, 0)
    // Sent again, nothing happens twice.
    const again = await createSale(who, input); assert.deepEqual([again.again, again.sale.id, await db.returnRequest.count({ where: { orderId: first.id } })], [true, sale.id, 1])
    const slip = (await receiptOf(sale.id, { t: translator(en), locale: 'en' } as Parameters<typeof receiptOf>[1]))!; assert.ok(slip.facts.some(f => f[1] === first.orderNumber)); assert.ok(slip.paid.some(p => p[0] === 'Items brought back'))
    // What was bought that way can come back in its turn.
    assert.equal((await createReturn(who, sale.id, { clientRef: ref(), reason: 'broken', method: 'CASH', rate: RATE, total: 1500, lines: [{ id: await lineOf(sale.id), quantity: 1, goods: true }] })).back.refundAmount, 1500)
  }))
  it('a cheaper item gives the difference back; the same price moves no money; the same item can be swapped when it is the last', inA(async () => {
    const { who, shift } = await cashier(), a = await make(1000, 1), b = await make(400), { sale: first } = await createSale(who, cart(a, 1)), was = (await drawer(db, shift)).usd
    const same = await createSale(who, cart(a, 1, { paid: {}, ...await trade(first.id, 1, 1000) })); assert.deepEqual([(await drawer(db, shift)).usd - was, await onHand(a)], [0, 0])
    await createSale(who, cart(b, 1, { paid: {}, ...await trade(same.sale.id, 1, 1000) })); assert.deepEqual([(await drawer(db, shift)).usd - was, await onHand(a)], [-600, 1])
  }))
  it('refuses what isn’t so, and leaves nothing behind', inA(async () => {
    const { who } = await cashier(), a = await make(1000), b = await make(1500), { sale: first } = await createSale(who, cart(a, 1)), count = () => db.order.count(), was = await count()
    const attempt = async (more: object, change: object = {}) => createSale(who, cart(b, 1, { paid: { CASH: 500 }, ...await trade(first.id, 1, 1000, more), ...change }))
    await assert.rejects(attempt({ total: 1400 }, { paid: { CASH: 100 } }), key('invoices.err.changed')); await assert.rejects(attempt({ lines: [{ id: await lineOf(first.id), quantity: 2, goods: true }] }), key('bills.err.left')); await assert.rejects(attempt({ saleId: 'none' }), key('till.err.noSale')); await assert.rejects(attempt({}, { paid: { CASH: 400 } }), key('till.err.left'))
    await assert.rejects(attempt({}, { offline: { madeAt: new Date().toISOString(), shiftId: 'x', vatBps: 1100, included: true, step: 1000 } }), (e: unknown) => e instanceof UserError)
    await runAsCompany(without('exchange'), () => assert.rejects(attempt({}), key('exchange.err.off')))
    assert.deepEqual([await count(), await db.returnRequest.count({ where: { orderId: first.id } }), await onHand(a), await onHand(b)], [was, 0, 9, 10])
    const c = await db.customer.create({ data: { name: 'Points', code: `X-${++made}` } }); await db.pointEntry.create({ data: { customerId: c.id, type: 'GIVEN', points: 500, actorId: 'x', reason: 'gift' } })
    const { sale: byPoints } = await createSale(who, cart(a, 1, { customerId: c.id, paid: { CASH: 500, POINTS: 500 } })); await assert.rejects(tradeOf(byPoints.orderNumber), key('exchange.err.paid')); await assert.rejects(async () => createSale(who, cart(b, 1, { paid: { CASH: 500 }, ...await trade(byPoints.id, 1, 1000) })), key('exchange.err.paid'))
  }))
  it('two at once take it back once; a large one needs a manager', inA(async () => {
    const x = await cashier(), y = await cashier(), a = await make(1000), b = await make(1000), { sale: first } = await createSale(x.who, cart(a, 1)), swapIt = async (who: Person) => createSale(who, cart(b, 1, { paid: {}, ...await trade(first.id, 1, 1000) }))
    const done = await Promise.allSettled([swapIt(x.who), swapIt(y.who)]); assert.deepEqual(done.map(d => d.status).sort(), ['fulfilled', 'rejected']); assert.deepEqual([await onHand(a), await onHand(b)], [10, 9])
    const dear = await make(100_000), boss = await person('pos.approve'); await savePin(boss.id, PIN); const { sale: big } = await createSale(x.who, cart(dear, 1)), more = async () => cart(dear, 1, { paid: {}, ...await trade(big.id, 1, 100_000) })
    await assert.rejects(async () => createSale(x.who, await more()), key('till.err.return')); assert.equal((await createSale(x.who, { ...await more(), approval: { managerId: boss.id, pin: PIN } })).back!.approvedById, boss.id)
  }))
  it('is found by the number on the receipt, as far as something is left', inA(async () => {
    const { who } = await cashier(), a = await make(1000), { sale } = await createSale(who, cart(a, 2)), n = String(Number(sale.orderNumber.slice(2)))
    for (const q of [sale.orderNumber, n, sale.orderNumber.toLowerCase()]) assert.deepEqual([(await tradeOf(q)).saleId, (await tradeOf(q)).lines[0].left], [sale.id, 2]); for (const q of ['', 'S-99999', 'x']) await assert.rejects(tradeOf(q), key('till.err.noSale'))
    await createReturn(who, sale.id, { clientRef: ref(), reason: 'broken', method: 'CASH', rate: RATE, total: 2000, lines: [{ id: await lineOf(sale.id), quantity: 2, goods: true }] }); await assert.rejects(tradeOf(sale.orderNumber), key('credits.err.nothing'))
  }))
  it('the database itself refuses one side without the other', inA(async () => {
    const { who, shift } = await cashier(), a = await make(1000), { sale } = await createSale(who, cart(a, 1))
    await assert.rejects(sql(`BEGIN; INSERT INTO "TillPayment" ("id", "shiftId", "orderId", "method", "amount") VALUES ('e1', '${shift.id}', '${sale.id}', 'EXCHANGE', 5), ('e2', '${shift.id}', '${sale.id}', 'CASH', -5); COMMIT;`), /does not add up/)
  }))
})

describe('weighed goods', () => {
  it('the scale’s barcode gives the item and its weight; a whole code comes first; off means off', inA(async () => {
    const { who } = await cashier(), ean = (b: string) => b + gtinCheckDigit(b), olives = await make(850, 5000, { measure: 'KG', barcode: '123' }), scan = ean('210012301250'), find = (q = scan) => tillItems(q, '', 'shop')
    assert.deepEqual(await find(), []); await saveScale({ starts: '21', digits: 5, skip: 0, value: 'WEIGHT' })
    const [hit] = await find(); assert.deepEqual([hit.productId, hit.weighed], [olives.productId, 1250]); assert.deepEqual(await find(ean('210099901250')), [])
    await createSale(who, { ...cart(olives, 1), total: 1063, paid: { CASH: 1063 }, lines: [{ productId: hit.productId, variantId: null, quantity: hit.weighed, unitPrice: 850, measure: 'KG', pack: null, lowered: false }] }); assert.equal(await onHand(olives), 3750)
    await runAsCompany(without('scale'), async () => assert.deepEqual(await find(), []))
    const own = await make(500, 1, { barcode: scan }); assert.deepEqual((await find()).map(i => [i.productId, i.weighed]), [[own.productId, undefined]])
    await assert.rejects(saveScale({ starts: '9', digits: 5, skip: 0, value: 'WEIGHT' }), key('scale.err.rule')); await saveScale(null); assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).scaleRule, null)
  }))
})

describe('an unknown barcode', () => {
  it('becomes an item that can be sold, by someone who may or with a manager', inA(async () => {
    const { who } = await cashier('products.manage'), input = { barcode: '5281234500017', name: 'Rose soap', price: 350, quantity: 4 }
    input.barcode = '528123450001' + gtinCheckDigit('528123450001')
    const { product, item } = await quickItem(who, input); assert.deepEqual([item!.productId, item!.free, item!.prices[0].price, !!product.sku], [product.id, 4, 350, true]); await createSale(who, cart({ productId: product.id, variantId: null, price: 350 }, 1))
    await assert.rejects(quickItem(who, input), (e: unknown) => e instanceof UserError); await assert.rejects(quickItem(who, { ...input, barcode: 'NEW-10001', price: 0 }), (e: unknown) => e instanceof UserError)
    const plain = await cashier(), boss = await person('pos.approve'); await savePin(boss.id, PIN); await assert.rejects(quickItem(plain.who, { ...input, barcode: 'NEW-10002' }), key('quick.err.manager')); assert.equal(await db.product.count({ where: { barcode: 'NEW-10002' } }), 0)
    assert.equal((await quickItem(plain.who, { ...input, barcode: 'NEW-10002', approval: { managerId: boss.id, pin: PIN } })).approvedById, boss.id)
  }))
})

describe('what was turned off', () => {
  it('stops at the till: discount codes', inA(async () => {
    const { who } = await cashier(), a = await make(1000), c = await saveCoupon(null, { code: 'OFFTEN', percent: 10 }), sell = () => createSale(who, cart(a, 1, { coupon: c.code, total: 900, paid: { CASH: 900 } }))
    await runAsCompany(without('coupons'), () => assert.rejects(sell(), (e: unknown) => e instanceof UserError)); await sell()
  }))
})

describe('another company', () => {
  it('can’t exchange A’s sale, nor see its items or its scale', async () => {
    const sale = await runAsCompany(world.a, async () => { await saveScale({ starts: '21', digits: 5, skip: 0, value: 'WEIGHT' }); const { who } = await cashier(); return (await createSale(who, cart(await make(1000), 1))).sale })
    await runAsCompany(world.b, async () => {
      const { who } = await cashier(), b = await make(1500); assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).scaleRule, null)
      await assert.rejects(tradeOf(sale.orderNumber), key('till.err.noSale')); await assert.rejects(createSale(who, cart(b, 1, { paid: { CASH: 500 }, exchange: { saleId: sale.id, total: 1000, reason: 'Exchanged', method: 'CASH', rate: RATE, lines: [{ id: 'x', quantity: 1, goods: true }] } })), key('till.err.noSale'))
    })
  })
})
