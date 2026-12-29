import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { dropHeld, heldList, holdReturn } from '@/lib/held-returns-server'
import { LISTS } from '@/lib/lists'
import { feesOn, listRows, saveRow, taxesIn } from '@/lib/lists-server'
import { deliveryList, orderPage, saveOrder, sendDelivery } from '@/lib/orders-server'
import type { Permission } from '@/lib/permissions'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { createCreditNote, createInvoice, invoicePage } from '@/lib/receivables-server'
import { lineAmounts } from '@/lib/receivables'
import { adjustStock, type Unit } from '@/lib/stock'
import { priceSale, type SaleFee } from '@/lib/till'
import { readChecks } from '@/lib/till-offline'
import { saveTillScreen, tillScreen } from '@/lib/till-screen-server'
import { createReturn, createSale, openShift, returnable, saveRegister, setRate, tillCategories, tillItems, tillList } from '@/lib/till-server'
import { UserError } from '@/lib/user-error'
import { addLines, taxParts } from '@/lib/vat'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), RATE = 89_500, ME = 'someone'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }); await setRate('x', RATE) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work), inB = (work: () => Promise<void>) => () => runAsCompany(world.b, work)
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
type Person = Parameters<typeof openShift>[0]
let made = 0
const person = async (...permissions: Permission[]): Promise<Person> => {
  const n = ++made, role = await db.staffRole.create({ data: { name: `Role ${n}`, permissions } }), u = await db.user.create({ data: { name: `Person ${n}`, email: `p${n}@lists.example`, role: 'SUPPORT', staffRoleId: role.id } })
  return { id: u.id, name: u.name, role: u.role, permissions } as Person
}
const cashier = async (...more: Permission[]) => { const who = await person('pos.sell', ...more), { shift } = await openShift(who, { clientRef: ref(), registerId: (await saveRegister(null, { name: `Register ${++made}`, locationId: 'shop' })).id, usd: 0, lbp: 0 }); return { who, shift } }
const make = async (stock = 0, more: object = {}): Promise<Unit> => {
  const sku = `L${++made}`, unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }
  if (stock) await adjustStock('x', { unit, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  return unit
}
const customer = async () => (await db.customer.create({ data: { name: 'Someone', code: `L-${++made}` } })).id
type Item = { unit: Unit; quantity: number; vatBps?: number; price?: number }
type Taken = SaleFee & { id: string }
const cart = (items: Item[], { fees = [] as Taken[], ...more }: { fees?: Taken[] } & Record<string, unknown> = {}) => {
  const lines = items.map(i => ({ ...i.unit, quantity: i.quantity, unitPrice: i.price ?? 1000, listPrice: 1000, measure: 'PIECE', pack: null, vatBps: i.vatBps ?? 1100, lowered: (i.price ?? 1000) < 1000 })), sums = priceSale(lines, (more.discount as { percent: number }) ?? null, true, fees)
  return { clientRef: ref(), rate: RATE, total: sums.total, paid: { CASH: sums.total }, lines, fees: fees.map((f, i) => ({ id: f.id, amount: sums.fees[i].total, vatBps: f.vatBps })), ...more }
}
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { ...u, locationId: 'shop' } }))?.quantity ?? 0

describe('taxes', () => {
  it('start as the company’s VAT and one without, and the VAT is one figure in both places', inA(async () => {
    assert.deepEqual((await taxesIn(db)).map(t => [t.id, t.bps]), [['vat', 1100], ['exempt', 0]])
    await saveRow('taxes', 'vat', { percent: 12 }); assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).vatBps, 1200)
    await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100 } }); assert.equal((await db.tax.findUniqueOrThrow({ where: { id: 'vat' } })).bps, 1100)
    // The two stay on, and the one without VAT stays without.
    await saveRow('taxes', 'exempt', { percent: 9, active: false, name: 'Exempt' }); assert.deepEqual(await db.tax.findUniqueOrThrow({ where: { id: 'exempt' }, select: { bps: true, active: true, name: true } }), { bps: 0, active: true, name: 'Exempt' })
    await assert.rejects(sql(`UPDATE "Tax" SET bps = 5 WHERE id = 'exempt'`)); await assert.rejects(sql(`UPDATE "Tax" SET active = false WHERE id = 'vat'`))
    for (const [bad, k] of [[{ name: 'x', percent: 5 }, 'name'], [{ name: 'Big', percent: 51 }, 'percent'], [{ name: 'Fine', percent: 1.234 }, 'percent'], [{ name: 'EXEMPT', percent: 1 }, 'taken']] as const) await assert.rejects(saveRow('taxes', null, bad), key(`smallLists.err.${k}`))
    await assert.rejects(saveRow('taxes', 'none', { name: 'None', percent: 5 }), key('smallLists.err.gone'))
  }))
  it('a product keeps its own, also for what still reads the old yes or no', inA(async () => {
    const low = await saveRow('taxes', null, { name: 'Reduced', printName: 'VAT (reduced)', percent: 5 }), of = async (more: object) => db.product.findUniqueOrThrow({ where: { id: (await make(0, more)).productId }, select: { taxId: true, taxable: true } })
    assert.deepEqual([await of({}), await of({ taxId: 'vat' }), await of({ taxId: 'exempt' }), await of({ taxable: false }), await of({ taxId: low.id })], [{ taxId: null, taxable: true }, { taxId: null, taxable: true }, { taxId: 'exempt', taxable: false }, { taxId: 'exempt', taxable: false }, { taxId: low.id, taxable: true }])
    const p = (await make()).productId; await sql(`UPDATE "Product" SET taxable = false WHERE id = '${p}'`); assert.equal((await db.product.findUniqueOrThrow({ where: { id: p } })).taxId, 'exempt')
    assert.equal((await listRows('taxes')).find(r => r.id === low.id)!.used, 1); await assert.rejects(make(0, { taxId: 'nothing' }))
  }))
  it('one invoice with three of them: each at its rate, printed by its name, and kept when the list changes', inA(async () => {
    const low = await saveRow('taxes', null, { name: 'Books', printName: 'VAT on books', percent: 5 }), c = await customer(), line = (tax: string, bps: number) => ({ description: `Work ${tax}`, quantity: 1, unitPrice: 10_000, tax, bps })
    const lines = [line('vat', 1100), line(low.id, 500), line('exempt', 0)], total = addLines(lines.map(l => lineAmounts({ ...l, pack: null, measure: 'PIECE', discountBps: 0, vatBps: l.bps }, true)), true).total
    let id = ''
    assert.deepEqual(await diff(async () => { id = (await createInvoice(ME, { clientRef: ref(), customerId: c, lines, total })).invoice.id }), { receivable: 30_000, sales: -28_533, tax: -1467 })
    await saveRow('taxes', low.id, { name: 'Books', printName: 'Something else', percent: 9, active: false })
    const { lines: kept } = (await invoicePage(id))!; assert.deepEqual(taxParts(kept, true), [{ bps: 1100, name: null, on: 9009, vat: 991 }, { bps: 500, name: 'VAT on books', on: 9524, vat: 476 }, { bps: 0, name: 'Exempt', on: 10_000, vat: 0 }])
    const { note } = await createCreditNote(ME, id, { clientRef: ref(), reason: 'too much', goods: false, lines: [{ id: kept[1].id, quantity: 1 }] }); assert.deepEqual((await db.creditNoteLine.findMany({ where: { creditNoteId: note.id } })).map(l => [l.vatBps, l.vatAmount, l.taxName]), [[500, 476, 'VAT on books']])
    await assert.rejects(createInvoice(ME, { clientRef: ref(), customerId: c, lines: [{ ...lines[0], tax: 'made-up' }], total: 10_000 }), key('error.invalid'))
  }))
  it('at the till, and a late sale keeps the VAT the customer was charged', inA(async () => {
    const low = await saveRow('taxes', null, { name: 'Food', percent: 5 }), { who, shift } = await cashier(), x = await make(9, { taxId: low.id }), y = await make(9), offline = { madeAt: new Date(Date.now() - 60_000).toISOString(), shiftId: shift.id, vatBps: 1100, included: true, step: 1000 }
    const { sale } = await createSale(who, cart([{ unit: x, quantity: 1, vatBps: 500 }, { unit: y, quantity: 1 }])); const items = await db.orderItem.findMany({ where: { orderId: sale.id }, orderBy: { position: 'asc' } }); assert.deepEqual(items.map(i => [i.vatBps, i.vatAmount, i.taxName]), [[500, 48, 'Food'], [1100, 99, null]]); assert.equal(sale.taxTotal, 147)
    await saveRow('taxes', low.id, { name: 'Food', percent: 7 })
    const late = (await createSale(who, cart([{ unit: x, quantity: 1, vatBps: 500 }], { offline }))).sale; assert.equal(late.taxTotal, 48); assert.deepEqual(readChecks(late.toCheck).map(c => c.what), ['vat'])
    assert.equal((await tillItems('', '', 'shop')).find(i => i.productId === x.productId)?.tax, low.id)
  }))
})

describe('extra fees', () => {
  it('come on top of the goods after the discount, with their own tax, into the books', inA(async () => {
    const wrap = await saveRow('fees', null, { name: 'Wrapping', amount: 200, taxId: 'exempt' }), service = await saveRow('fees', null, { name: 'Service', percent: 10, always: true }), { who } = await cashier('pos.discount'), x = await make(9)
    const fees: Taken[] = [{ id: wrap.id, amount: 200, bps: null, vatBps: 0 }, { id: service.id, amount: null, bps: 1000, vatBps: 1100 }]; await db.companyProfile.update({ where: { id: 1 }, data: { tillDiscount: 50 } })
    const data = cart([{ unit: x, quantity: 2 }], { fees, discount: { percent: 10 } }); assert.equal(data.total, 1800 + 200 + 180); let sale = ''
    assert.deepEqual(await diff(async () => { sale = (await createSale(who, data)).sale.id }), { cash: 2180, sales: -(2180 - 178 - 18), tax: -196, stock: -800, cogs: 800 })
    assert.equal((await createSale(who, data)).again, true); assert.equal(await onHand(x), 7); assert.deepEqual((await listRows('fees')).map(r => [r.name, r.used, r.worth]), [['Service', 1, 180], ['Wrapping', 1, 200]])
    // Refused when it is not what the list says, or no longer there.
    await assert.rejects(createSale(who, cart([{ unit: x, quantity: 1 }], { fees: [{ ...fees[0], amount: 100 }] })), key('invoices.err.changed')); await assert.rejects(createSale(who, { ...cart([{ unit: x, quantity: 1 }]), fees: [{ id: 'gone', amount: 1, vatBps: 0 }] }), key('smallLists.err.gone'))
    // Given back: the money, and nothing for a shelf.
    const f = (await returnable(sale))!, back = f.lines.filter(l => !l.productId); assert.equal(back.length, 2)
    assert.deepEqual(await diff(() => createReturn(who, sale, { clientRef: ref(), reason: 'not wrapped', method: 'CASH', rate: RATE, total: 380, lines: back.map(l => ({ id: l.id, quantity: 1, goods: true })), approval: undefined })), { cash: -380, refunds: 362, tax: 18 }); assert.equal(await onHand(x), 7); assert.deepEqual((await returnable(sale))!.lines.map(l => l.left), [2, 0, 0])
  }))
  it('a late sale keeps what the till took, and says so when the list differs', inA(async () => {
    const fee = await saveRow('fees', null, { name: 'Bag', amount: 25 }), { who, shift } = await cashier(), x = await make(9), offline = { madeAt: new Date(Date.now() - 60_000).toISOString(), shiftId: shift.id, vatBps: 1100, included: true, step: 1000 }, took: Taken = { id: fee.id, amount: 25, bps: null, vatBps: 1100 }
    const same = (await createSale(who, cart([{ unit: x, quantity: 1 }], { fees: [took], offline }))).sale; assert.deepEqual([same.grandTotal, readChecks(same.toCheck).length], [1025, 0])
    await saveRow('fees', fee.id, { name: 'Bag', amount: 50 }); const old = (await createSale(who, cart([{ unit: x, quantity: 1 }], { fees: [took], offline }))).sale; assert.equal(old.grandTotal, 1025); assert.deepEqual(readChecks(old.toCheck).map(c => c.what), ['fee'])
    await saveRow('fees', fee.id, { name: 'Bag', amount: 50, active: false }); assert.ok(!(await feesOn()).some(f => f.id === fee.id)); await assert.rejects(createSale(who, cart([{ unit: x, quantity: 1 }], { fees: [{ ...took, amount: 50 }] })), key('smallLists.err.gone'))
    for (const bad of [{ name: 'Free' }, { name: 'Free', amount: 0 }, { name: 'Free', amount: 1.5 }]) await assert.rejects(saveRow('fees', null, bad), key('bills.err.amount')); await assert.rejects(saveRow('fees', null, { name: 'Taxed', amount: 1, taxId: 'nothing' }), key('smallLists.err.gone'))
    await assert.rejects(sql(`UPDATE "OrderItem" SET "feeId" = NULL WHERE "feeId" = '${fee.id}'`))
  }))
})

describe('reasons for a discount', () => {
  it('are asked for once there is one, only when something is given by hand', inA(async () => {
    const { who, shift } = await cashier('pos.discount'), x = await make(20), off = { discount: { percent: 10 } }; await db.companyProfile.update({ where: { id: 1 }, data: { tillDiscount: 50 } })
    await createSale(who, cart([{ unit: x, quantity: 1 }], off))
    const why = await saveRow('discount-reasons', null, { name: 'Damaged box' })
    await assert.rejects(createSale(who, cart([{ unit: x, quantity: 1 }], off)), key('reasons.err.choose')); await assert.rejects(createSale(who, cart([{ unit: x, quantity: 1, price: 900 }], { reasonId: 'gone' })), key('reasons.err.choose'))
    const { sale } = await createSale(who, cart([{ unit: x, quantity: 1, price: 900 }], { reasonId: why.id })); assert.deepEqual([sale.discountReasonId, sale.givenByHand], [why.id, 100])
    const plain = (await createSale(who, cart([{ unit: x, quantity: 1 }], { reasonId: why.id }))).sale; assert.deepEqual([plain.discountReasonId, plain.givenByHand], [null, 0])
    const offline = { madeAt: new Date(Date.now() - 60_000).toISOString(), shiftId: shift.id, vatBps: 1100, included: true, step: 1000 }; assert.equal((await createSale(who, cart([{ unit: x, quantity: 1 }], { ...off, offline }))).sale.givenByHand, 100)
    assert.deepEqual((await listRows('discount-reasons')).map(r => [r.name, r.used, r.worth]), [['Damaged box', 1, 100]])
    await saveRow('discount-reasons', why.id, { name: 'Damaged box', active: false }); await createSale(who, cart([{ unit: x, quantity: 1 }], off))
  }))
})

describe('delivery types', () => {
  it('are on the order and its deliveries; one turned off stays where it was', inA(async () => {
    const way = await saveRow('delivery-types', null, { name: 'Our driver', price: 300 }), c = await customer(), x = await make(9), body = (more: object = {}) => ({ clientRef: ref(), customerId: c, locationId: 'shop', confirm: true, lines: [{ ...x, quantity: 1, unitPrice: 1000, tax: 'vat' }, { description: 'Our driver', quantity: 1, unitPrice: 300, tax: 'exempt' }], total: 1300, deliveryTypeId: way.id, ...more })
    const { order } = await saveOrder(ME, 'ORDER', body()), page = (await orderPage('ORDER', order.id))!; assert.equal(page.order.deliveryType?.name, 'Our driver'); assert.deepEqual(page.lines.map(l => l.taxId), ['vat', 'exempt'])
    await sendDelivery(ME, { orderId: order.id, clientRef: ref(), lines: [{ id: page.lines[0].id, quantity: 1 }] }); const list = await deliveryList({ view: 'all', driverId: '', q: '', page: 1, size: 20 }); assert.equal(list.rows.find(r => r.orderId === order.id)?.way, 'Our driver')
    const kept = (await saveOrder(ME, 'ORDER', body())).order, lines = (await orderPage('ORDER', kept.id))!.lines; await saveRow('delivery-types', way.id, { name: 'Our driver', price: 300, active: false }); await assert.rejects(saveOrder(ME, 'ORDER', body()), key('smallLists.err.gone'))
    // This one may still be changed, and keeps it.
    const second = (await saveOrder(ME, 'ORDER', body({ deliveryTypeId: null }))).order; assert.equal((await saveOrder(ME, 'ORDER', { ...body(), version: 1, lines: lines.map(l => ({ id: l.id, productId: l.productId, variantId: l.variantId, description: l.description, quantity: 1, unitPrice: l.unitPrice, tax: l.taxId })) }, kept.id)).order.deliveryTypeId, way.id); await assert.rejects(saveOrder(ME, 'ORDER', body({ version: 1 }), second.id), key('smallLists.err.gone'))
    assert.equal((await listRows('delivery-types'))[0].used, 2); await assert.rejects(sql(`DELETE FROM "DeliveryType" WHERE id = '${way.id}'`))
  }))
})

describe('the till’s screen', () => {
  it('shows what was put first, then what sells, and hides what has no tile without stopping its sale', inA(async () => {
    const [a, b, c] = [await make(5), await make(5), await make(5)], one = await db.collection.create({ data: { name: 'Drinks', slug: 'drinks', products: { create: [a, b, c].map(p => ({ productId: p.productId })) } } }), two = await db.collection.create({ data: { name: 'Bread', slug: 'bread', products: { create: { productId: a.productId } } } })
    const saved = await saveTillScreen({ categories: [{ id: two.id, hidden: false }, { id: one.id, hidden: false }], first: [c.productId, a.productId], hidden: [b.productId] }); assert.deepEqual(saved, { categories: 2, hiddenCategories: 0, first: 2, hidden: 1 })
    assert.deepEqual((await tillCategories()).map(x => x.name), ['Bread', 'Drinks']); const { categories, first, hidden } = await tillScreen(); assert.deepEqual([categories.map(x => x.id), first.map(p => p.id), hidden.map(p => p.id)], [[two.id, one.id], [c.productId, a.productId], [b.productId]])
    const kept = await tillList('shop'); assert.deepEqual(kept.slice(0, 2).map(i => i.productId), [c.productId, a.productId]); assert.equal(kept.find(i => i.productId === b.productId)?.hidden, true)
    await saveTillScreen({ categories: [{ id: one.id, hidden: true }], first: [], hidden: [b.productId] }); assert.deepEqual((await tillCategories()).map(x => x.name), ['Bread'])
    const { who } = await cashier(); await createSale(who, cart([{ unit: b, quantity: 1 }])); assert.equal(await onHand(b), 4)
    await assert.rejects(saveTillScreen({ first: ['gone'] }), key('products.err.gone')); await assert.rejects(saveTillScreen({ first: [a.productId], hidden: [a.productId] }), key('error.invalid')); await saveTillScreen({ categories: [{ id: one.id, hidden: false }] })
  }))
})

describe('returns on hold', () => {
  it('nothing moves until it is finished; there is one for a sale, and it ends with the return', inA(async () => {
    const boss = await person('pos.sell', 'pos.approve'), { who } = await cashier('pos.approve'), x = await make(9), { sale } = await createSale(who, cart([{ unit: x, quantity: 3 }])), id = (await returnable(sale.id))!.lines[0].id, input = { reason: 'Wrong size', method: 'CASH', lines: [{ id, quantity: 2, goods: true }] }
    assert.deepEqual(await diff(() => holdReturn(who.id, sale.id, input)), {}); assert.equal(await onHand(x), 6); assert.deepEqual((await heldList()).map(h => [h.saleId, h.reason, h.lines.map(l => l.quantity)]), [[sale.id, 'Wrong size', [2]]])
    await holdReturn(boss.id, sale.id, { ...input, reason: 'Wrong colour' }); assert.equal(await db.heldReturn.count({ where: { orderId: sale.id } }), 1); assert.equal((await returnable(sale.id))!.sale.heldReturns[0].reason, 'Wrong colour')
    for (const [bad, k] of [[{ ...input, reason: 'x' }, 'receive.err.reason'], [{ ...input, method: 'GOLD' }, 'bills.err.method'], [{ ...input, lines: [] }, 'credits.err.nothing'], [{ ...input, lines: [{ id, quantity: 4 }] }, 'returns.held.err.gone'], [{ ...input, lines: [{ id: 'other', quantity: 1 }] }, 'error.invalid']] as const) await assert.rejects(holdReturn(who.id, sale.id, bad), key(k)); await assert.rejects(holdReturn(who.id, 'none', input), key('till.err.noSale'))
    const back = (await createReturn(who, sale.id, { clientRef: ref(), reason: 'Wrong colour', method: 'CASH', rate: RATE, total: 2000, lines: input.lines, approval: undefined })), held = await db.heldReturn.findFirstOrThrow({ where: { orderId: sale.id } }); assert.equal(held.status, 'DONE'); assert.ok(held.returnId); assert.ok(back); assert.equal(await onHand(x), 8); assert.equal((await heldList()).length, 0)
    await assert.rejects(dropHeld(who.id, held.id), key('returns.held.err.ended')); const next = (await holdReturn(who.id, sale.id, { ...input, lines: [{ id, quantity: 1 }] })).held; await dropHeld(who.id, next.id); await assert.rejects(dropHeld(who.id, next.id), key('returns.held.err.ended')); assert.equal((await heldList()).length, 0)
  }))
})

describe('another company', () => {
  it('has its own lists, and reaches none of these', async () => {
    let ids = { tax: '', fee: '', reason: '', way: '', sale: '', line: '', held: '', product: '' }
    await inA(async () => {
      const { who } = await cashier(), x = await make(3), { sale } = await createSale(who, cart([{ unit: x, quantity: 1 }])), line = (await returnable(sale.id))!.lines[0].id
      ids = { tax: (await saveRow('taxes', null, { name: 'Only here', percent: 3 })).id, fee: (await saveRow('fees', null, { name: 'Only here', amount: 5 })).id, reason: (await saveRow('discount-reasons', null, { name: 'Only here' })).id, way: (await saveRow('delivery-types', null, { name: 'Only here' })).id, sale: sale.id, line, product: x.productId, held: (await holdReturn(who.id, sale.id, { reason: 'Later', method: 'CASH', lines: [{ id: line, quantity: 1 }] })).held.id }
    })()
    await inB(async () => {
      for (const kind of LISTS) assert.ok(!(await listRows(kind)).some(r => r.name === 'Only here'), kind)
      for (const [kind, id] of [['taxes', ids.tax], ['fees', ids.fee], ['discount-reasons', ids.reason], ['delivery-types', ids.way]] as const) await assert.rejects(saveRow(kind, id, { name: 'Taken over', percent: 1, amount: 1 }), key('smallLists.err.gone'))
      assert.equal((await heldList()).length, 0); await assert.rejects(dropHeld('x', ids.held), key('returns.held.err.ended')); await assert.rejects(holdReturn('x', ids.sale, { reason: 'Later', method: 'CASH', lines: [{ id: ids.line, quantity: 1 }] }), key('till.err.noSale')); await assert.rejects(saveTillScreen({ first: [ids.product] }), key('products.err.gone'))
      const { who } = await cashier(), y = await make(3); await assert.rejects(createSale(who, { ...cart([{ unit: y, quantity: 1 }]), fees: [{ id: ids.fee, amount: 5, vatBps: 0 }] }), key('smallLists.err.gone')); await assert.rejects(createInvoice(ME, { clientRef: ref(), customerId: await customer(), lines: [{ description: 'x', quantity: 1, unitPrice: 100, tax: ids.tax }], total: 100 }), key('error.invalid'))
    })()
    await inA(async () => { assert.equal((await db.heldReturn.findUniqueOrThrow({ where: { id: ids.held } })).status, 'HELD') })()
  })
})
