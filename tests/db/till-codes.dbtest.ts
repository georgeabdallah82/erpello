import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday } from '@/lib/batches'
import { newCardCode, showCard } from '@/lib/codes'
import { couponFor, couponList, saveCoupon } from '@/lib/codes-server'
import { runAsCompany } from '@/lib/company/current'
import { cardList, cardPage, closeCard, giftCardFor, giveCard } from '@/lib/gift-cards-server'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { adjustStock, type Unit } from '@/lib/stock'
import { priceSale, type Off } from '@/lib/till'
import { findKept, lateNumber, readChecks } from '@/lib/till-offline'
import { closeShift, createReturn, createSale, drawer, dropLate, openShift, returnable, saleList, savePin, saveRegister, sellGiftCard, setRate, shiftPage, tillList } from '@/lib/till-server'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, PIN = '4826'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true, tillCodes: true, tillGiftCards: true } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
type Person = Parameters<typeof openShift>[0]
let made = 0
const person = async (...permissions: Permission[]): Promise<Person> => {
  const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@codes.example`, role: 'SUPPORT', staffRoleId: role.id } })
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
const holds = async (id: string) => { const d = await drawer(db, await db.posShift.findUniqueOrThrow({ where: { id } })); return [d.usd, d.lbp] }
const code = async (more: object = {}) => saveCoupon(null, { code: `CODE${++made}`, percent: 10, ...more })
const gift = async (who: Person, amount: number, more: object = {}) => { const c = newCardCode(), { card } = await sellGiftCard(who, { clientRef: ref(), code: showCard(c), amount, method: 'CASH', ...more }); return { id: card.id, code: c } }
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('discount codes', () => {
  it('takes its part off a sale without a manager, and is counted from the sales', inA(async () => {
    const who = await cashier(), x = await make(10), c = await code(); await open(who)
    const data = cart(x, 2, { off: { percent: 10 }, coupon: c.code.toLowerCase() }), { sale } = await createSale(who, data)
    assert.deepEqual([sale.grandTotal, sale.discountTotal, sale.couponCode, sale.couponId, sale.approvedById], [1800, 200, c.code, c.id, null])
    assert.equal((await createSale(who, data)).again, true)
    const row = (await couponList()).find(r => r.id === c.id)!; assert.deepEqual([row.used, row.given], [1, 200])
    // An amount never takes more than the sale.
    const five = await code({ percent: null, amount: 500 }); assert.equal((await createSale(who, cart(x, 1, { off: { amount: 500 }, coupon: five.code }))).sale.grandTotal, 500)
  }))
  it('refuses a code that can’t be used, a wrong total, and a code beside a discount given by hand', inA(async () => {
    const who = await cashier(), x = await make(20), one = await customer('Once'), other = await customer('Other'), today = await companyToday(); await open(who)
    const no = async (c: { code: string }, k: string, more: More = {}) => assert.rejects(createSale(who, cart(x, 1, { off: { percent: 10 }, coupon: c.code, ...more })), key(k), k)
    await no({ code: 'NOTHING' }, 'coupons.err.unknown'); await no(await code({ active: false }), 'coupons.err.unknown'); await no(await code({ startsOn: day(3) }), 'coupons.err.early'); await no(await code({ endsOn: day(-3) }), 'coupons.err.over')
    await no(await code({ minTotal: 1001 }), 'coupons.err.min', { off: { percent: 10, min: 1001 } }); await no(await code(), 'coupons.err.both', { discount: { percent: 5 } }); await no(await code(), 'invoices.err.changed', { off: null })
    const once = await code({ oncePerCustomer: true }), use = (customerId: string) => createSale(who, cart(x, 1, { off: { percent: 10 }, coupon: once.code, customerId }))
    await no(once, 'coupons.err.who'); await use(one); await assert.rejects(use(one), key('coupons.err.again')); await use(other)
    // A price lowered by hand still needs a manager.
    await assert.rejects(createSale(who, cart(x, 1, { price: 900, usual: 1000, off: { percent: 10 }, coupon: (await code()).code })), key('till.err.discount'))
    await db.companyProfile.update({ where: { id: 1 }, data: { tillCodes: false } }); await assert.rejects(couponFor(once.code, one, today), key('coupons.err.offNow')); await db.companyProfile.update({ where: { id: 1 }, data: { tillCodes: true } })
  }))
  it('gives its last use to one of two sales at once', inA(async () => {
    const c = await code({ maxUses: 1 }), x = await make(10), people = await Promise.all([cashier(), cashier(), cashier()]); for (const p of people) await open(p)
    const done = await Promise.allSettled(people.map(p => createSale(p, cart(x, 1, { off: { percent: 10 }, coupon: c.code }))))
    assert.equal(done.filter(d => d.status === 'fulfilled').length, 1); for (const d of done) if (d.status === 'rejected') key('coupons.err.allUsed')(d.reason)
  }))
  it('is saved once under its name, and keeps it after it was used', inA(async () => {
    for (const [bad, k] of [[{ code: 'A' }, 'code'], [{ code: 'BAD!' }, 'code'], [{ percent: 101 }, 'off'], [{ percent: null }, 'off'], [{ maxUses: 1.5 }, 'uses'], [{ startsOn: day(2), endsOn: day(1) }, 'days']] as const) await assert.rejects(code(bad), key(`coupons.err.${k}`))
    const c = await code(), d = await code(); await assert.rejects(saveCoupon(null, { code: c.code.toLowerCase(), percent: 5 }), key('coupons.err.taken')); await assert.rejects(saveCoupon(d.id, { code: c.code, percent: 5 }), key('coupons.err.taken'))
    const who = await cashier(), x = await make(1); await open(who); await createSale(who, cart(x, 1, { off: { percent: 10 }, coupon: c.code }))
    await assert.rejects(saveCoupon(c.id, { code: 'OTHER-NAME', percent: 10 }), key('coupons.err.used')); assert.equal((await saveCoupon(c.id, { code: c.code, percent: 20, active: false })).active, false); await assert.rejects(saveCoupon('none', { code: 'SOME', percent: 1 }), key('coupons.err.gone'))
  }))
})

describe('gift cards', () => {
  it('sold for cash, spent in part, given back and spent again: the drawer, the books and what is left', inA(async () => {
    const who = await cashier(), shift = await open(who, 1000), x = await make(10); let card = { id: '', code: '' }
    assert.deepEqual(await diff(async () => { card = await gift(who, 5000) }), { cash: 5000, credit: -5000 }); assert.deepEqual(await holds(shift.id), [6000, 0]); assert.equal((await shiftPage(shift.id))!.figures.cards.CASH, 5000)
    let sale = ''
    assert.deepEqual(await diff(async () => { sale = (await createSale(who, cart(x, 3, { giftCard: showCard(card.code), paid: { GIFT_CARD: 2500, CASH: 500 } }))).sale.id }), { cash: 500, credit: 2500, sales: -2703, tax: -297, stock: -1200, cogs: 1200 })
    assert.equal((await giftCardFor(card.code, day(0))).left, 2500); assert.deepEqual(await holds(shift.id), [6500, 0])
    // All of it comes back for cash: only what came in as cash goes out, the rest goes on the card.
    const f = (await returnable(sale))!, worth = f.lines[0].totalPrice
    const back = (method: string, quantity: number, total: number) => createReturn(who, sale, { clientRef: ref(), reason: 'came back', method, rate: RATE, total, lines: [{ id: f.lines[0].id, quantity, goods: true }], approval: undefined })
    const boss = await manager(), approval = { managerId: boss.id, pin: PIN }
    await createReturn(who, sale, { clientRef: ref(), reason: 'came back', method: 'CASH', rate: RATE, total: worth, lines: [{ id: f.lines[0].id, quantity: 3, goods: true }], approval })
    assert.equal((await giftCardFor(card.code, day(0))).left, 5000); assert.deepEqual(await holds(shift.id), [6000, 0]); await assert.rejects(back('CASH', 1, 1000))
    const page = (await cardPage(card.id))!; assert.deepEqual(page.moves.map(m => [m.type, m.amount]), [['SOLD', 5000], ['USED', -2500], ['BACK', 2500]]); assert.equal(page.left, 5000)
    const entry = await db.giftCardEntry.findFirstOrThrow({ where: { cardId: card.id } }); assert.equal((await recordLinks([`gift:${entry.id}`])).get(`gift:${entry.id}`), `/admin/gift-cards/${card.id}`)
  }))
  it('a card sold in pounds, a card given for nothing, and one closed', inA(async () => {
    const who = await cashier(), shift = await open(who)
    await gift(who, 1000, { method: 'CASH_LBP', lbp: 895_000, rate: RATE }); assert.deepEqual(await holds(shift.id), [0, 895_000]); await assert.rejects(gift(who, 999, { method: 'CASH_LBP', lbp: 895_000, rate: RATE }), key('invoices.err.changed')); await assert.rejects(gift(who, 1000, { method: 'CASH_LBP', lbp: 895_000, rate: 90_000 }), key('till.err.rate'))
    const c = newCardCode(), input = { clientRef: ref(), code: c, amount: 700, reason: 'Thank you' }; let id = ''
    assert.deepEqual(await diff(async () => { id = (await giveCard(who.id, input)).card.id }), { discounts: 700, credit: -700 }); assert.equal((await giveCard(who.id, input)).again, true)
    await assert.rejects(closeCard(who.id, id, { reason: 'lost', left: 600 }), key('gifts.err.moved')); await assert.rejects(closeCard(who.id, id, { reason: '', left: 700 }), key('receive.err.reason'))
    assert.deepEqual(await diff(() => closeCard(who.id, id, { reason: 'lost', left: 700 })), { credit: 700, gift_unused: -700 }); await assert.rejects(giftCardFor(c, day(0)), key('gifts.err.closed')); await assert.rejects(closeCard(who.id, id, { reason: 'lost', left: 0 }), key('gifts.err.closed'))
  }))
  it('refuses what a card can’t do, and never takes more than is on it', inA(async () => {
    const who = await cashier(), x = await make(50), a = await gift(who, 1).catch(e => { key('till.err.closed')(e); return null }); assert.equal(a, null); await open(who)
    const card = await gift(who, 1500), pay = (c: string, n: number, more: More = {}) => createSale(who, cart(x, 1, { giftCard: c, paid: { GIFT_CARD: n, ...(n < 1000 ? { CASH: 1000 - n } : {}) }, ...more }))
    await assert.rejects(pay('NOSUCHCARD99', 1000), key('gifts.err.unknown')); await assert.rejects(pay(card.code, 1200), key('till.err.over')); await assert.rejects(createSale(who, cart(x, 2, { giftCard: card.code, paid: { GIFT_CARD: 2000 } })), key('gifts.err.left'))
    await assert.rejects(gift(who, 100, { code: card.code }), key('gifts.err.taken')); await assert.rejects(gift(who, 100, { code: 'SHORT' }), key('gifts.err.code')); await assert.rejects(gift(who, 0), key('bills.err.amount')); await assert.rejects(gift(who, 100, { endsOn: day(-2) }), key('gifts.err.day'))
    // Three tills at once, one card with enough for one of them.
    const people = await Promise.all([cashier(), cashier(), cashier()]); for (const p of people) await open(p)
    const done = await Promise.allSettled(people.map(p => createSale(p, cart(x, 1, { giftCard: card.code, paid: { GIFT_CARD: 1000 } })))); assert.equal(done.filter(d => d.status === 'fulfilled').length, 1); assert.equal((await giftCardFor(card.code, day(0))).left, 500)
    await sql(`UPDATE "GiftCard" SET "endsOn" = '2020-01-01' WHERE id = '${card.id}'`); await assert.rejects(pay(card.code, 500), key('gifts.err.over'))
    assert.deepEqual((await cardList({ q: showCard(card.code), state: '', page: 1, size: 10 })).rows.map(r => [r.id, r.state, r.left]), [[card.id, 'over', 500]]); assert.equal((await cardList({ q: card.code.slice(-4), state: 'over', page: 1, size: 10 })).rows[0].id, card.id); assert.equal((await cardList({ q: card.code.slice(0, 8), state: '', page: 1, size: 10 })).rows.length, 0)
    await db.companyProfile.update({ where: { id: 1 }, data: { tillGiftCards: false } }); await assert.rejects(gift(who, 100), key('gifts.err.offNow')); await db.companyProfile.update({ where: { id: 1 }, data: { tillGiftCards: true } })
  }))
  it('the database itself refuses more than is left, a changed card, and a code in clear', inA(async () => {
    const who = await cashier(), shift = await open(who), card = await gift(who, 300)
    await assert.rejects(sql(`INSERT INTO "GiftCardEntry" (id, "cardId", type, amount, reason, "actorId") VALUES ('over', '${card.id}', 'CLOSED', -301, 'too much', 'x')`), /less than that/); await assert.rejects(sql(`UPDATE "GiftCardEntry" SET amount = 900 WHERE "cardId" = '${card.id}'`)); await assert.rejects(sql(`DELETE FROM "GiftCard" WHERE id = '${card.id}'`), /cannot be changed/)
    await assert.rejects(sql(`UPDATE "GiftCard" SET "closedAt" = now() WHERE id = '${card.id}'`), /cannot be changed/); const row = await db.giftCard.findUniqueOrThrow({ where: { id: card.id } }); assert.ok(!JSON.stringify(row).includes(card.code)); assert.equal(row.last4, card.code.slice(-4)); assert.ok(shift)
  }))
})

describe('sales made without internet', () => {
  const late = (shiftId: string, more: object = {}) => ({ offline: { madeAt: new Date(Date.now() - 60_000).toISOString(), shiftId, vatBps: 1100, included: true, step: 1000, ...more } })
  const checks = (sale: { toCheck: unknown }) => readChecks(sale.toCheck).map(c => c.what)
  it('is recorded once, as any other sale, and nothing to check when everything still matches', inA(async () => {
    const who = await cashier(), shift = await open(who), x = await make(10), data = cart(x, 2, late(shift.id)); let sale: Awaited<ReturnType<typeof createSale>>['sale']
    assert.deepEqual(await diff(async () => { const all = await Promise.all([1, 2, 3].map(() => createSale(who, data))); assert.equal(new Set(all.map(a => a.sale.id)).size, 1); sale = all[0].sale }), { cash: 2000, sales: -1802, tax: -198, stock: -800, cogs: 800 })
    assert.ok(sale!.sentAt && sale!.sentAt > sale!.createdAt); assert.deepEqual(checks(sale!), []); assert.equal(await onHand(x), 8); assert.deepEqual(await holds(shift.id), [2000, 0])
    assert.deepEqual((await saleList({ q: lateNumber(data.clientRef), cashierId: who.id, page: 1, size: 5 })).rows.map(r => [r.id, r.late, r.check]), [[sale!.id, true, false]])
    // The one that did arrive before the line went down is not recorded again.
    const online = cart(x, 1), first = (await createSale(who, online)).sale; assert.equal((await createSale(who, { ...online, ...late(shift.id) })).sale.id, first.id); assert.equal(await onHand(x), 7)
  }))
  it('takes what is there from stock and writes down whatever no longer matches', inA(async () => {
    const who = await cashier(), shift = await open(who), x = await make(1), data = cart(x, 3, { ...late(shift.id), off: { percent: 50 }, discount: { percent: 50 } })
    await db.product.update({ where: { id: x.productId }, data: { basePrice: 1200, status: 'DRAFT' } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1200 } }); await setRate('x', 90_000)
    try {
      const { sale } = await createSale(who, data); assert.deepEqual(checks(sale).sort(), ['discount', 'notOnSale', 'price', 'rate', 'stock', 'vat']); assert.deepEqual([sale.grandTotal, sale.vatBps, sale.lbpRate], [1500, 1100, RATE]); assert.equal(await onHand(x), 0)
      assert.ok((await saleList({ q: '', cashierId: '', check: true, page: 1, size: 50 })).rows.some(r => r.id === sale.id))
    } finally { await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100 } }); await setRate('x', RATE) }
    await assert.rejects(createSale(who, { ...cart(x, 1, late(shift.id)), rate: 12_345 }), key('till.err.rate'))
  }))
  it('arrives after its shift was closed: into the open one, or it waits; a wrong clock is said', inA(async () => {
    const who = await cashier(), first = await open(who), x = await make(9), data = cart(x, 1, late(first.id)); await closeShift(who, first.id, { usd: 0, lbp: 0 }); await assert.rejects(createSale(who, data), key('till.err.closed'))
    const second = await open(who), { sale } = await createSale(who, data); assert.equal(sale.posShiftId, second.id); assert.ok(checks(sale).includes('shift')); assert.deepEqual(await holds(second.id), [1000, 0])
    const early = (await createSale(who, cart(x, 1, late(second.id, { madeAt: '2001-01-01T00:00:00Z' })))).sale; assert.deepEqual(checks(early), ['clock']); assert.ok(early.createdAt >= second.openedAt)
  }))
  it('refuses what a till never keeps, and someone else’s shift', inA(async () => {
    const who = await cashier(), shift = await open(who), x = await make(9), other = await cashier(); await open(other)
    for (const more of [{ paid: { CARD: 1000 } }, { customerId: await customer('Late') }, { coupon: 'ANY' }, { giftCard: 'ANYCARD99999' }]) await assert.rejects(createSale(who, cart(x, 1, { ...late(shift.id), ...more })), key('till.err.late'))
    await assert.rejects(createSale(other, cart(x, 1, late(shift.id))), key('till.err.noShift')); await assert.rejects(createSale(who, cart(x, 1, late(shift.id, { madeAt: 'never' }))), key('error.invalid'))
    const boss = await manager(), sale = { clientRef: ref(), total: 1000, madeAt: 'then', lines: [{ name: 'Thing', quantity: 1 }] }; await assert.rejects(dropLate(who, sale), key('till.err.drop')); assert.deepEqual((await dropLate(who, { ...sale, approval: { managerId: boss.id, pin: PIN } })).lines, ['1 \u00d7 Thing'])
  }))
  it('the list a till keeps finds every barcode, with its pack and the usual price', inA(async () => {
    const x = await make(5, { barcode: '6291041500213', packs: [{ name: 'Box', size: 6, price: null }] }), sku = (await db.product.findUniqueOrThrow({ where: { id: x.productId } })).sku, off = await make(1, { status: 'DRAFT' }); await db.productBarcode.create({ data: { code: 'BOX-CODE', productId: x.productId, packName: 'Box' } })
    const list = await tillList('shop'); assert.ok(!list.some(i => i.productId === off.productId)); const [hit] = findKept(list, '6291041500213'); assert.deepEqual([hit.productId, hit.pack, hit.prices.map(p => p.price)], [x.productId, null, [1000, 6000]])
    assert.deepEqual(findKept(list, 'box-code').map(i => [i.productId, i.pack?.size]), [[x.productId, 6]]); assert.equal(findKept(list, sku.toLowerCase())[0].productId, x.productId)
  }))
})

describe('another company', () => {
  it('has none of A’s codes, cards or kept items, and its cards don’t work in A', async () => {
    let coupon = '', card = { id: '', code: '' }, shift = '', product = '', who!: Person
    await runAsCompany(world.a, async () => { who = await cashier(); shift = (await open(who)).id; const x = await make(3); product = x.productId; coupon = (await code()).code; card = await gift(who, 900) })
    await runAsCompany(world.b, async () => {
      await assert.rejects(couponFor(coupon, null, day(0)), key('coupons.err.unknown')); await assert.rejects(giftCardFor(card.code, day(0)), key('gifts.err.unknown')); assert.equal(await cardPage(card.id), null); await assert.rejects(closeCard('x', card.id, { reason: 'mine now', left: 900 }), key('gifts.err.unknown'))
      assert.deepEqual([(await couponList()).length, (await cardList({ q: '', state: '', page: 1, size: 10 })).rows.length], [0, 0]); assert.ok(!(await tillList('shop')).some(i => i.productId === product))
      const theirs = await cashier(); await assert.rejects(createSale(theirs, { ...cart({ productId: product, variantId: null }, 1), offline: { madeAt: new Date().toISOString(), shiftId: shift, vatBps: 1100, included: true, step: 1000 } }), key('till.err.noShift'))
    })
    await runAsCompany(world.a, async () => assert.equal((await giftCardFor(card.code, day(0))).left, 900))
  })
})
