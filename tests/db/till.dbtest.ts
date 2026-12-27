import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances, leftOut, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { homeSales } from '@/lib/home-sales'
import { messagesFor, translator } from '@/lib/i18n'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { createInvoice, customerStatement, owedBy, voidInvoice, receivePayment, saveTerms } from '@/lib/receivables-server'
import { adjustStock, type Unit } from '@/lib/stock'
import { priceSale } from '@/lib/till'
import { closeShift, createReturn, createSale, currentRate, drawer, moveCash, openShift, payAtTill, receiptOf, returnable, saleList, savePin, saveRegister, saveRules, setRate, shiftList, shiftPage, soldToday, tillCategories, tillItems, tillNow } from '@/lib/till-server'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, PIN = '4826'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
type Person = Parameters<typeof openShift>[0]
let made = 0
const person = async (...permissions: Permission[]): Promise<Person> => {
  const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@till.example`, role: 'SUPPORT', staffRoleId: role.id } })
  return { id: u.id, name: u.name, role: u.role, permissions } as Person
}
const cashier = () => person('pos.sell')
const manager = async () => { const m = await person('pos.sell', 'pos.approve'); await savePin(m.id, PIN); return m }
const register = async () => (await saveRegister(null, { name: `Register ${++made}`, locationId: 'shop' })).id
const open = async (who: Person, usd = 0, lbp = 0) => (await openShift(who, { clientRef: ref(), registerId: await register(), usd, lbp })).shift
const customer = async (name: string, more: object = {}) => (await db.customer.create({ data: { name, code: `T-${++made}`, ...more } })).id
const make = async (stock = 0, more: object = {}): Promise<Unit> => {
  const sku = `T${++made}`, unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1110, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }
  if (stock) await adjustStock('x', { unit, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  return unit
}
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { ...u, locationId: 'shop' } }))?.quantity ?? 0
type L = Unit & { quantity: number; unitPrice?: number; listPrice?: number; measure?: string; pack?: { name: string; size: number }; free?: boolean }
const cart = (lines: L[], more: Record<string, unknown> = {}) => {
  const full = lines.map(l => ({ unitPrice: 1110, measure: 'PIECE', pack: null, listPrice: l.unitPrice ?? 1110, ...l, vatBps: l.free ? 0 : 1100 })), { total } = priceSale(full, (more.discount as object | undefined) ?? null, true)
  return { clientRef: ref(), rate: RATE, total, paid: { CASH: total }, lines: full.map(l => ({ ...l, lowered: l.unitPrice < l.listPrice })), ...more }
}
const sell = async (who: Person, lines: L[], more: Record<string, unknown> = {}) => (await createSale(who, cart(lines, more))).sale
const back = async (who: Person, id: string, counts: number[], more: Record<string, unknown> = {}) => {
  const f = (await returnable(id))!, share = (n: number, l: { quantity: number; left: number }, c: number) => { const at = (x: number) => Math.floor((2 * n * x + l.quantity) / (2 * l.quantity)); return at(l.quantity - l.left + c) - at(l.quantity - l.left) }
  return (await createReturn(who, id, { clientRef: ref(), reason: 'came back', method: 'CASH', rate: RATE, lines: counts.map((quantity, i) => ({ id: f.lines[i].id, quantity, goods: true })), total: counts.reduce((n, c, i) => n + share(f.lines[i].totalPrice, f.lines[i], c), 0), ...more })).back
}
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }
const holds = async (id: string) => { const d = await drawer(db, await db.posShift.findUniqueOrThrow({ where: { id } })); return [d.usd, d.lbp] }

describe('selling', () => {
  it('VAT, stock, the drawer and the books; the same sale sent twice is one', inA(async () => {
    const who = await cashier(), shift = await open(who, 5000, 500_000), x = await make(20), y = await make(5, { taxable: false }), data = cart([{ ...x, quantity: 3 }, { ...y, quantity: 1, unitPrice: 1110, free: true }], { paid: { CASH: 5000 } })
    const changes = await diff(async () => { const { sale } = await createSale(who, data); assert.match(sale.orderNumber, /^S-\d{5}$/); assert.deepEqual([sale.grandTotal, sale.taxTotal, sale.locationId, sale.lbpRate], [4440, 330, 'shop', RATE]) })
    assert.deepEqual(changes, { cash: 4440, sales: -4110, tax: -330, stock: -1600, cogs: 1600 }); assert.deepEqual([await onHand(x), await onHand(y)], [17, 4])
    // $50 for $44.40: $5 back, and 60 cents in pounds.
    assert.deepEqual(await holds(shift.id), [5000 + 5000 - 500, 500_000 - 53_000])
    assert.equal((await createSale(who, data)).again, true)
    const same = cart([{ ...x, quantity: 1 }]), many = await Promise.all([1, 2, 3, 4].map(() => createSale(who, same))); assert.equal(new Set(many.map(m => m.sale.id)).size, 1); assert.equal(await onHand(x), 16)
  }))
  it('packs, kilos, pounds and a card', inA(async () => {
    const who = await cashier(), shift = await open(who), box = await make(30, { packs: [{ name: 'Box', size: 12, price: null }], basePrice: 1000 }), loose = await make(5000, { measure: 'KG', basePrice: 333 })
    const lines: L[] = [{ ...box, quantity: 24, unitPrice: 12_000, pack: { name: 'Box', size: 12 } }, { ...loose, measure: 'KG', quantity: 1500, unitPrice: 333 }], total = cart(lines).total
    const changes = await diff(async () => { await sell(who, lines, { paid: { CARD: 14_000, CASH_LBP: 9_400_000 }, change: 'LBP' }) }); assert.equal(total, 24_500); assert.equal(changes.card, 14_000); assert.equal(changes.cash, 10_500); assert.deepEqual([await onHand(box), await onHand(loose)], [6, 3500])
    assert.deepEqual(await holds(shift.id), [0, 9_400_000 - 1000])
  }))
  it('refuses what a sale can’t be, and leaves nothing behind', inA(async () => {
    const who = await cashier(), x = await make(2), one = [{ ...x, quantity: 1 }], no = (more: object, k: string, lines: L[] = one) => assert.rejects(sell(who, lines, more as Record<string, unknown>), key(k), k)
    await no({}, 'till.err.closed'); const shift = await open(who)
    await no({ lines: [] }, 'till.err.empty'); await no({ total: 1109 }, 'invoices.err.changed'); await no({ paid: { CASH: 1000 } }, 'till.err.left'); await no({ paid: { CARD: 1111 } }, 'till.err.over'); await no({ paid: { CASH: 1110, ACCOUNT: 0 }, customerId: 'x' }, 'customers.err.gone'); await no({ paid: { ACCOUNT: 1110 } }, 'till.err.who')
    await no({ paid: { CASH_LBP: 994_000 }, rate: 90_000 }, 'till.err.rate'); await no({}, 'till.err.price', [{ ...x, quantity: 1, unitPrice: 1000 }]); await no({}, 'till.err.price', [{ ...x, quantity: 1, unitPrice: 1200 }]); await no({}, 'packs.err.gone', [{ ...x, quantity: 2, pack: { name: 'Box', size: 2 } }]); await no({}, 'products.err.gone', [{ productId: 'x', variantId: null, quantity: 1 }])
    // Its drawer has no change to give.
    await no({ paid: { CASH: 100 * 100, CASH_LBP: 0 }, change: 'LBP' }, 'till.err.drawer'); await assert.rejects(sell(who, [{ ...x, quantity: 3 }]), e => e instanceof UserError)
    await db.product.update({ where: { id: x.productId }, data: { status: 'DRAFT' } }); await no({}, 'till.err.notOnSale'); assert.deepEqual(await tillItems((await db.product.findUniqueOrThrow({ where: { id: x.productId } })).sku, '', 'shop'), [])
    assert.equal(await db.order.count({ where: { posShiftId: shift.id } }), 0); assert.equal(await onHand(x), 2); assert.deepEqual(await holds(shift.id), [0, 0])
  }))
  it('two tills selling the last one: one sells it', inA(async () => {
    const x = await make(1), a = await cashier(), b = await cashier(); await open(a); await open(b)
    const both = await Promise.allSettled([a, b].map(w => sell(w, [{ ...x, quantity: 1 }]))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await onHand(x), 0)
  }))
  it('a discount: a cashier needs a manager, some may give up to the limit, and prices lowered count too', inA(async () => {
    const boss = await manager(), who = await cashier(), gives = await person('pos.sell', 'pos.discount'), x = await make(20), one = [{ ...x, quantity: 1 }], low = [{ ...x, quantity: 1, unitPrice: 900, listPrice: 1110 }]; await open(who); await open(gives)
    await assert.rejects(sell(who, one, { discount: { percent: 1 } }), key('till.err.discount')); await assert.rejects(sell(who, low), key('till.err.discount')); assert.equal((await sell(gives, one, { discount: { percent: 10 } })).approvedById, null); await assert.rejects(sell(gives, one, { discount: { percent: 11 } }), key('till.err.discount')); await assert.rejects(sell(gives, low), key('till.err.discount'))
    const s = await sell(who, low, { discount: { amount: 100 }, approval: { managerId: boss.id, pin: PIN } }); assert.deepEqual([s.approvedById, s.discountTotal, s.grandTotal], [boss.id, 100, 800]); const [l] = await db.orderItem.findMany({ where: { orderId: s.id } }); assert.deepEqual([l.unitPrice, l.listPrice, l.discount, l.totalPrice], [900, 1110, 100, 800])
  }))
  it('a PIN: wrong ones are counted even when nothing is saved, five lock it, and only a manager’s counts', inA(async () => {
    const boss = await manager(), who = await cashier(), x = await make(5), one = [{ ...x, quantity: 1 }], ask = (pin: string, managerId = boss.id) => sell(who, one, { discount: { percent: 50 }, approval: { managerId, pin } }); await open(who)
    for (const bad of ['1234', '1111', '12', '9876', 'abcd', '123456789']) await assert.rejects(savePin(boss.id, bad), key('till.err.pin'), bad)
    for (let i = 0; i < 4; i++) await assert.rejects(ask('0000'), key('till.err.wrongPin')); await assert.rejects(ask('0000'), key('till.err.locked')); await assert.rejects(ask(PIN), key('till.err.locked')); await assert.rejects(ask(PIN, who.id), key('till.err.manager'))
    await savePin(boss.id, '7391'); assert.equal((await ask('7391')).approvedById, boss.id); await db.user.update({ where: { id: boss.id }, data: { isActive: false } }); await assert.rejects(ask('7391'), key('till.err.manager'))
  }))
  it('on an account: what they paid ahead is used first, then within their limit, then a manager', inA(async () => {
    const boss = await manager(), who = await cashier(), x = await make(50), c = await customer('Regular'), later = (more: object = {}) => sell(who, [{ ...x, quantity: 1 }], { customerId: c, paid: { ACCOUNT: 1110 }, ...more }), day = new Date(new Date().toISOString().slice(0, 10)); await open(who)
    await assert.rejects(later(), key('till.err.later')); await receivePayment('x', { clientRef: ref(), customerId: c, amount: 1500, method: 'CASH', ahead: true })
    assert.deepEqual(await diff(() => later()), { receivable: 1110, sales: -1000, tax: -110, stock: -400, cogs: 400 }); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 390 }); await assert.rejects(later(), key('till.err.later')); assert.equal((await later({ approval: { managerId: boss.id, pin: PIN } })).approvedById, boss.id)
    await saveTerms('x', c, { days: 30, limit: 2000 }); await later(); await assert.rejects(later(), key('till.err.later')); assert.equal((await owedBy(db, c)).owed, 1830)
    const s = await customerStatement(c, new Date(0), new Date(+day + 864e5)); assert.equal(s.closing, 1830); assert.ok(s.lines.filter(l => l.type === 'CHARGE').every(l => /^S-/.test(l.number ?? '') && l.saleId))
    // Paid at the till, it goes in the drawer and off what they owe.
    const shift = (await tillNow(who.id)).shift!, before = await holds(shift.id); assert.deepEqual(await diff(async () => { await payAtTill(who, { clientRef: ref(), customerId: c, method: 'CASH', amount: 1000 }) }), { cash: 1000, receivable: -1000 }); assert.deepEqual(await holds(shift.id), [before[0] + 1000, before[1]]); assert.equal((await owedBy(db, c)).owed, 830)
    await assert.rejects(payAtTill(who, { clientRef: ref(), customerId: c, method: 'CASH', amount: 1000 }), key('receive.err.more')); await assert.rejects(payAtTill(await cashier(), { clientRef: ref(), customerId: c, method: 'CASH', amount: 1 }), key('till.err.closed'))
  }))
  it('finds what to sell with the customer’s prices, and prints in their language', inA(async () => {
    const who = await cashier(), x = await make(9, { packs: [{ name: 'Box', size: 12, price: null }] }), list = await db.priceList.create({ data: { name: 'Tenth off', discountBps: 1000 } }), c = await customer('Arabic', { language: 'ar', priceListId: list.id }), { sku } = await db.product.findUniqueOrThrow({ where: { id: x.productId } }); await open(who)
    const [item] = await tillItems(sku, c, 'shop'); assert.deepEqual([item.free, item.prices], [9, [{ size: null, price: 999 }, { size: 12, price: 11_988 }]]); const s = await sell(who, [{ ...x, quantity: 1, unitPrice: 999 }], { customerId: c }), en = { t: translator(messagesFor('en')), locale: 'en' as const }
    const slip = (await receiptOf(s.id, en))!; assert.equal(slip.locale, 'ar'); assert.match(slip.title, /[\u0600-\u06ff]/); const other = (await receiptOf((await sell(who, [{ ...x, quantity: 1 }])).id, en))!; assert.deepEqual([other.locale, other.title, other.lines[0].total], ['en', 'Tax receipt', '$11.10']); assert.ok((await tillItems('', '', 'shop')).some(i => i.productId === x.productId))
  }))
})
describe('returns', () => {
  it('worth what was paid, in parts, with the VAT, the stock and the books; never twice', inA(async () => {
    const who = await cashier(), shift = await open(who, 10_000), x = await make(10), boss = await manager(), yes = { managerId: boss.id, pin: PIN }, s = await sell(who, [{ ...x, quantity: 3 }], { discount: { amount: 30 }, approval: yes }), at = async () => (await db.order.findUniqueOrThrow({ where: { id: s.id } })).paymentStatus
    assert.equal(s.grandTotal, 3300); assert.deepEqual(await diff(() => back(who, s.id, [1])), { refunds: 991, tax: 109, cash: -1100, stock: 400, cogs: -400 }); assert.equal(await onHand(x), 8); assert.equal(await at(), 'PARTIALLY_REFUNDED')
    await assert.rejects(back(who, s.id, [3]), key('bills.err.left'));
    const f = (await returnable(s.id))!, both = await Promise.allSettled([1, 2].map(() => createReturn(who, s.id, { clientRef: ref(), reason: 'broken one', method: 'CASH', rate: RATE, total: 2200, lines: [{ id: f.lines[0].id, quantity: 2, goods: false }] }))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await onHand(x), 8, 'damaged goods stay out'); assert.equal(await at(), 'REFUNDED'); assert.deepEqual((await holds(shift.id))[0], 10_000)
    assert.equal((await saleList({ q: s.orderNumber.slice(2), cashierId: 'nobody', page: 1, size: 5 })).rows[0].returned, 3300)
  }))
  it('a large one needs a manager; an account gets its part back; a card only what it paid', inA(async () => {
    const boss = await manager(), who = await cashier(), shift = await open(who, 50_000), x = await make(20), c = await customer('Back'); await saveTerms('x', c, { days: 30, limit: null })
    const big = await sell(who, [{ ...x, quantity: 3 }]); await assert.rejects(back(who, big.id, [3]), key('till.err.return')); assert.equal((await back(who, big.id, [3], { approval: { managerId: boss.id, pin: PIN } })).approvedById, boss.id)
    const mixed = await sell(who, [{ ...x, quantity: 2 }], { customerId: c, paid: { CARD: 1220, ACCOUNT: 1000 } }); assert.deepEqual(await diff(() => back(who, mixed.id, [2])), { refunds: 2000, tax: 220, cash: -1220, receivable: -1000, stock: 800, cogs: -800 }); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 0 })
    const card = await sell(who, [{ ...x, quantity: 1 }], { paid: { CARD: 500, CASH: 610 } }); await assert.rejects(back(who, card.id, [1], { method: 'CARD' }), key('till.err.route')); await assert.rejects(back(who, card.id, [1], { method: 'ACCOUNT' }), key('till.err.who')); await assert.rejects(back(who, card.id, [1], { reason: 'x' }), key('receive.err.reason')); await assert.rejects(back(who, card.id, [1], { total: 5 }), key('invoices.err.changed'))
    // Kept as credit, no money leaves.
    const cash = await sell(who, [{ ...x, quantity: 1 }], { customerId: c }), before = await holds(shift.id); await back(who, cash.id, [1], { method: 'ACCOUNT' }); assert.deepEqual(await holds(shift.id), before); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 1110 })
    const poor = await cashier(); await open(poor); await assert.rejects(back(poor, card.id, [1]), key('till.err.drawer'))
  }))
  it('shows a category’s items only, with each one’s photo and category; what is hidden or not on sale is left out', inA(async () => {
    const kept = await make(3), other = await make(3), draft = await make(3), put = (id: string, productId: string) => db.collectionProduct.create({ data: { collectionId: id, productId } })
    for (const [id, name, isActive] of [['tc-a', 'A shelf', true], ['tc-b', 'B shelf', true], ['tc-off', 'Hidden', false], ['tc-none', 'Empty', true]] as const) await db.collection.create({ data: { id, name, slug: id, isActive } })
    await put('tc-a', kept.productId); await put('tc-b', other.productId); await put('tc-off', other.productId); await put('tc-a', draft.productId); await put('tc-none', draft.productId)
    await db.product.update({ where: { id: draft.productId }, data: { status: 'DRAFT' } }); await db.productImage.create({ data: { productId: kept.productId, url: 'products/x.png' } })
    assert.deepEqual((await tillCategories()).map(c => c.id).filter(id => id.startsWith('tc-')), ['tc-a', 'tc-b'])
    const inside = await tillItems('', '', 'shop', 'tc-a'); assert.deepEqual(inside.map(i => [i.productId, i.photo, i.category, i.tracked]), [[kept.productId, 'products/x.png', 'tc-a', true]])
    assert.deepEqual((await tillItems('', '', 'shop', 'tc-b')).map(i => [i.productId, i.photo, i.category]), [[other.productId, null, 'tc-b']]); assert.deepEqual(await tillItems('', '', 'shop', 'nothing'), [])
  }))
})
describe('the drawer', () => {
  it('one till for a person and one person for a till, also at once', inA(async () => {
    const a = await cashier(), b = await cashier(), r = await register(), r2 = await register(), r3 = await register(), go = (w: Person, registerId: string) => openShift(w, { clientRef: ref(), registerId, usd: 0, lbp: 0 })
    assert.equal((await Promise.allSettled([go(a, r), go(b, r)])).filter(x => x.status === 'fulfilled').length, 1); const c = await cashier(); assert.equal((await Promise.allSettled([go(c, r2), go(c, r3)])).filter(x => x.status === 'fulfilled').length, 1); await assert.rejects(go(await cashier(), r), key('till.err.busy')); await assert.rejects(go(await cashier(), 'x'), key('till.err.register'))
    await assert.rejects(saveRegister(r, { name: 'Off now', locationId: 'shop', active: false }), key('till.err.inUse')); await assert.rejects(saveRegister(null, { name: (await db.posRegister.findUniqueOrThrow({ where: { id: r } })).name.toUpperCase(), locationId: 'shop' }), key('till.err.taken'))
  }))
  it('cash in and out in both kinds of money, in the books; out needs a manager and what is there', inA(async () => {
    const who = await cashier(), boss = await manager(), shift = await open(who, 1000, 0), yes = { managerId: boss.id, pin: PIN }, move = (type: string, amount: number, currency = 'USD', more: object = {}) => moveCash(who, { clientRef: ref(), type, amount, currency, reason: 'a reason', ...more })
    assert.deepEqual(await diff(async () => { await move('CASH_IN', 895_000, 'LBP') }), { cash: 1000, equity: -1000 }); await assert.rejects(move('PETTY_CASH', 100), key('till.err.cashOut')); await assert.rejects(move('DEPOSIT', 1001, 'USD', { approval: yes }), key('till.err.drawer')); await assert.rejects(move('DEPOSIT', 5, 'USD', { reason: 'x', approval: yes }), key('receive.err.reason'))
    assert.deepEqual(await diff(async () => { await move('PETTY_CASH', 100, 'USD', { approval: yes }); await move('DEPOSIT', 200, 'USD', { approval: yes }); await move('WITHDRAWAL', 447_500, 'LBP', { approval: yes }) }), { cash: -800, petty_cash: 100, bank: 200, drawings: 500 }); assert.deepEqual(await holds(shift.id), [700, 447_500])
  }))
  it('closing: exact, a little off, far off with a manager, and the difference in the books', inA(async () => {
    const who = await cashier(), boss = await manager(), x = await make(9), close = (id: string, usd: number, lbp: number, more: object = {}, w = who) => closeShift(w, id, { usd, lbp, ...more }), a = await open(who, 1000, 895_000); await sell(who, [{ ...x, quantity: 1 }])
    await assert.rejects(close(a.id, 1000, 895_000), key('till.err.short')); await assert.rejects(close(a.id, 5000, 895_000), key('till.err.overCount')); await assert.rejects(close(a.id, 2110, 895_000, {}, await cashier()), key('till.err.noShift')); assert.deepEqual(await diff(() => close(a.id, 2110, 895_000)), {}); await assert.rejects(close(a.id, 2110, 895_000), key('till.err.wasClosed')); await assert.rejects(sell(who, [{ ...x, quantity: 1 }]), key('till.err.closed'))
    const b = await open(who, 1000, 895_000); assert.deepEqual(await diff(() => close(b.id, 1050, 805_500)), { cash: -50, over_short: 50 }); const c = await open(who, 1000, 0); assert.deepEqual(await diff(() => close(c.id, 500, 0, { note: 'lost', approval: { managerId: boss.id, pin: PIN } })), { cash: -500, over_short: 500 })
    // Left open, a manager closes it.
    const d = await open(who, 100); assert.equal((await close(d.id, 100, 0, {}, boss)).closedById, boss.id); const page = (await shiftPage(c.id))!; assert.deepEqual([page.shift.difference, page.shift.closeApprovedById, page.shift.closeNote], [-500, boss.id, 'lost']); assert.equal((await shiftList({ cashierId: who.id, page: 1, size: 9 })).rows.length, 4)
  }))
  it('a sale and a close at the same time: it is counted, or not made', inA(async () => {
    for (let i = 0; i < 4; i++) {
      const who = await cashier(), boss = await manager(), x = await make(2), s = await open(who, 0), [sale, close] = await Promise.allSettled([sell(who, [{ ...x, quantity: 1 }]), closeShift(boss, s.id, { usd: 0, lbp: 0 })]); assert.equal(close.status, 'fulfilled')
      const shift = await db.posShift.findUniqueOrThrow({ where: { id: s.id } }); assert.equal(shift.expectedUsd, sale.status === 'fulfilled' ? 1110 : 0); assert.equal(await onHand(x), sale.status === 'fulfilled' ? 1 : 2)
    }
  }))
  it('rules are kept as given, the rate too, and today’s total is what was sold less what came back', inA(async () => {
    await assert.rejects(saveRules({ discount: 101, return: 0, difference: 0, step: 1000 }), key('bills.err.amount')); await assert.rejects(setRate('x', 5), key('receive.err.rate')); assert.equal(await currentRate(), RATE)
    const [t] = await db.$queryRaw<{ n: number }[]>`SELECT ((SELECT sum("grandTotal") FROM "Order") - (SELECT sum("refundAmount") FROM "ReturnRequest"))::float8 AS n`; assert.equal((await soldToday('Asia/Beirut')).total, t.n)
    await syncBooks(); const entries = await db.journalEntry.findMany({ where: { source: { startsWith: 'till_' } } }); assert.ok(entries.length > 20); assert.equal((await recordLinks(entries.map(e => e.documentKey))).size, entries.length); const out = await leftOut(); assert.equal(out.tooLarge, 0)
  }))
  it('the database itself keeps what was done', async () => {
    const no = (q: string, says: RegExp) => assert.rejects(sql(q), says, q)
    for (const q of ['UPDATE "TillPayment" SET "amount" = 1', 'DELETE FROM "TillPayment"', 'UPDATE "OrderItem" SET "quantity" = 9', 'DELETE FROM "Order"', 'UPDATE "Order" SET "grandTotal" = 1', 'UPDATE "ReturnRequest" SET "refundAmount" = 1', 'DELETE FROM "ReturnItem"', 'UPDATE "PosCashMovement" SET "reason" = \'x\'', 'UPDATE "PosShift" SET "openingUsd" = 9', 'DELETE FROM "PosShift"', 'DELETE FROM "PosExchangeRate"', 'UPDATE "PosShift" SET "countedUsd" = 1 WHERE "status" = \'CLOSED\'']) await no(q, /cannot be changed/)
    const [{ id: closed }] = await sql(`SELECT "id" FROM "PosShift" WHERE "status" = 'CLOSED' LIMIT 1`), [{ id: shift }] = await sql(`SELECT "id" FROM "PosShift" WHERE "status" = 'OPEN' LIMIT 1`), [{ id: order }] = await sql(`SELECT "id" FROM "Order" LIMIT 1`)
    await no(`INSERT INTO "TillPayment" ("id", "shiftId", "orderId", "method", "amount") VALUES ('z', '${closed}', '${order}', 'CASH', 5)`, /closed/); await no(`INSERT INTO "TillPayment" ("id", "shiftId", "orderId", "method", "amount") VALUES ('z', '${shift}', '${order}', 'CASH', 5)`, /does not add up/)
  })
})
describe('another company', () => {
  it('sees and reaches nothing of it', async () => {
    let who!: Person, shift = '', sale = '', reg = '', boss!: Person, x!: Unit
    await runAsCompany(world.a, async () => { who = await cashier(); boss = await manager(); const s = await open(who, 5000); shift = s.id; reg = s.registerId; x = await make(9); sale = (await sell(who, [{ ...x, quantity: 1 }])).id })
    await runAsCompany(world.b, async () => {
      const en = { t: translator(messagesFor('en')), locale: 'en' as const }
      assert.equal((await tillNow(who.id)).shift, null); assert.deepEqual((await tillNow(who.id)).registers, []); assert.equal(await returnable(sale), null); assert.equal(await receiptOf(sale, en), null); assert.equal(await shiftPage(shift), null); assert.equal((await saleList({ q: '', cashierId: '', page: 1, size: 9 })).total, 0); assert.equal((await soldToday('Asia/Beirut')).count, 0)
      await assert.rejects(openShift(who, { clientRef: ref(), registerId: reg }), key('till.err.register')); await assert.rejects(closeShift(boss, shift, { usd: 0, lbp: 0 }), key('till.err.noShift')); await assert.rejects(sell(who, [{ ...x, quantity: 1 }]), key('till.err.closed')); await assert.rejects(saveRegister(reg, { name: 'Mine now', locationId: 'shop' }), key('till.err.register'))
      const mine = await cashier(); await open(mine, 5000); await assert.rejects(sell(mine, [{ ...x, quantity: 1 }]), key('products.err.gone')); await assert.rejects(createReturn(mine, sale, { clientRef: ref(), reason: 'mine now', method: 'CASH', total: 1110, lines: [{ id: 'x', quantity: 1 }] }), key('till.err.noSale')); await assert.rejects(moveCash(mine, { clientRef: ref(), type: 'DEPOSIT', amount: 5, reason: 'mine now', approval: { managerId: boss.id, pin: PIN } }), key('till.err.manager'))
    })
    await runAsCompany(world.a, async () => { assert.equal((await returnable(sale))!.returns.length, 0); assert.equal((await db.posShift.findUniqueOrThrow({ where: { id: shift } })).status, 'OPEN') })
  })
})

describe('sales on the home page', () => {
  it('each day is the sum of the till and the invoices, a voided one is out, and each part has its own permission', inA(async () => {
    const see = (...permissions: Permission[]) => homeSales({ role: 'SUPPORT', permissions } as Person), all = async () => (await see('pos.approve', 'receivables.view'))!, seller = await cashier(), shift = await open(seller, 100_000), x = await make(50), before = await all(), today = (r: typeof before) => r.days.at(-1)!
    assert.ok(shift); assert.equal(before.days.length, 30); assert.equal(before.total, before.days.reduce((n, d) => n + d.till + d.invoices, 0))
    const sold = await sell(seller, [{ ...x, quantity: 2 }]), who = await customer('Rima'), bill = (total: number, issuedOn?: string) => createInvoice('x', { clientRef: ref(), customerId: who, locationId: 'shop', issuedOn, total, lines: [{ ...x, quantity: total / 1110, unitPrice: 1110, vat: true }] }), day = (n: number) => new Date(Date.parse(today(before).day) - n * 86_400_000).toISOString().slice(0, 10)
    const one = await bill(3330); await bill(1110, day(29)); await bill(5550, day(30)); await bill(2220, day(60))
    const after = await all()
    assert.deepEqual([today(after).till - today(before).till, today(after).invoices - today(before).invoices], [2220, 3330]); assert.equal(after.days[0].invoices - before.days[0].invoices, 1110)
    assert.equal(after.before - before.before, 5550, 'the 30 days before, and nothing older'); assert.equal(after.best.find(b => b.id === x.productId)!.total, 6660)
    await voidInvoice('x', one.invoice.id, 'by mistake'); assert.equal(today(await all()).invoices, today(before).invoices)
    // Past midnight UTC it is already the next day in Beirut, and at the till's edge of the 30 days nothing is lost.
    await sql(`BEGIN; ALTER TABLE "Order" DISABLE TRIGGER USER; UPDATE "Order" SET "createdAt" = '${day(3)} 22:30:00' WHERE id = '${sold.id}'; ALTER TABLE "Order" ENABLE TRIGGER USER; COMMIT`)
    const moved = await all(), gain = (n: number) => moved.days.at(-1 - n)!.till - before.days.at(-1 - n)!.till; assert.deepEqual([gain(3), gain(2)], [0, 2220])
    const tillOnly = (await see('pos.approve'))!, invoicesOnly = (await see('receivables.view'))!
    assert.ok(tillOnly.days.every(d => d.invoices === 0)); assert.ok(invoicesOnly.days.every(d => d.till === 0)); assert.equal(tillOnly.total + invoicesOnly.total, moved.total); assert.equal(await see('pos.sell', 'inventory.view'), null)
  }))
  it('never has another company’s', () => runAsCompany(world.b, async () => { const r = (await homeSales({ role: 'SUPPORT', permissions: ['pos.approve', 'receivables.view'] } as unknown as Person))!; assert.equal(r.total + r.before, 0); assert.deepEqual(r.best, []) }))
})
