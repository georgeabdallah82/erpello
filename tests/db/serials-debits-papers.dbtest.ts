import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { deliveryArrived, deliveryBack, orderPage, saveOrder as saveSale, sendDelivery } from '@/lib/orders-server'
import { billPage, createBill, debitBill, returnGoods, supplierDebits } from '@/lib/payables-server'
import { linkPage } from '@/lib/links-server'
import { paperList, paperOf, savePaper, savePaperLook } from '@/lib/papers-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, updateProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { createCreditNote, createInvoice, invoiceList, invoicePage, owedBy, voidInvoice } from '@/lib/receivables-server'
import { addSerials, deleteSerial, missingSerials, onShelf, removeSerial, serialList, serialPage } from '@/lib/serials-server'
import { adjustStock, type Unit } from '@/lib/stock'
import { findItems } from '@/lib/stock-list'
import { createReturn, createSale, openShift, returnable, saveRegister, setRate, tillItems } from '@/lib/till-server'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', RATE = 89_500
const world = twoCompanies(async () => {
  for (const id of ['shop', 'depot']) await db.storeLocation.create({ data: { id, name: id, handle: id, isDefault: id === 'shop' } })
  await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }); await db.supplier.create({ data: { id: 'sup', name: 'Phones Ltd', vatBps: 1100 } }); await setRate('x', RATE)
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => { assert.ok(e instanceof UserError, String(e)); assert.equal(e.key, k); return true }
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
let made = 0
const customer = async () => (await db.customer.create({ data: { name: `Client ${++made}`, code: `SN-${made}` } })).id
const input = (sku: string, more: object = {}) => readProduct({ name: `Phone ${sku}`, sku, basePrice: 1110, costPrice: 400, status: 'ACTIVE', serials: true, ...more })
const phone = async (stock: number, codes: string[] = [], locationId = 'shop'): Promise<Unit> => {
  const unit = { productId: (await createProduct(input(`PH${++made}`))).id, variantId: null }
  if (stock) await adjustStock(ME, { unit, locationId, kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  if (codes.length) await addSerials(ME, { unit, locationId, codes })
  return unit
}
const state = async (u: Unit) => Object.fromEntries((await db.serialNumber.findMany({ where: { productId: u.productId }, include: { shelf: true }, orderBy: { code: 'asc' } })).map(s => [s.code, s.shelf ? s.shelf.locationId + (s.deliveryId ? '*' : '') : s.status]))
const onHand = async (u: Unit, locationId = 'shop') => (await db.inventoryItem.findFirst({ where: { ...u, locationId } }))?.quantity ?? 0
const line = (u: Unit, quantity: number, serials?: string[]) => ({ ...u, quantity, unitPrice: 1110, vat: true, serials })
const invoice = async (customerId: string, lines: ReturnType<typeof line>[], more: object = {}) => (await createInvoice(ME, { clientRef: ref(), customerId, locationId: 'shop', lines, total: lines.reduce((n, l) => n + l.quantity * l.unitPrice, 0), ...more })).invoice
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }

describe('serial numbers', () => {
  it('are written down for pieces on the shelf, never more than there are', inA(async () => {
    const u = await phone(3); assert.deepEqual((await missingSerials()).filter(m => m.productId === u.productId).map(m => m.missing), [3])
    await addSerials(ME, { unit: u, locationId: 'shop', codes: [' ab  1 ', 'ab2'] }); assert.deepEqual(await state(u), { 'AB 1': 'shop', AB2: 'shop' })
    await assert.rejects(addSerials(ME, { unit: u, locationId: 'shop', codes: ['x1', 'x2'] }), key('serials.err.room')); await assert.rejects(addSerials(ME, { unit: u, locationId: 'shop', codes: ['ab2'] }), key('serials.err.ON_SHELF')); await assert.rejects(addSerials(ME, { unit: u, locationId: 'shop', codes: ['q', 'Q'] }), key('serials.err.twice'))
    const plain = { productId: (await createProduct(input(`PL${++made}`, { serials: false }))).id, variantId: null }; await adjustStock(ME, { unit: plain, locationId: 'shop', kind: 'add', quantity: 2, reason: 'found', seen: undefined }); await assert.rejects(addSerials(ME, { unit: plain, locationId: 'shop', codes: ['z'] }), key('serials.err.none'))
    // Two people at once can't fill one place twice.
    const both = await Promise.allSettled(['r1', 'r2'].map(c => addSerials(ME, { unit: u, locationId: 'shop', codes: [c] }))); assert.equal(both.filter(b => b.status === 'fulfilled').length, 1)
    // Nor can the database.
    await assert.rejects(sql(`UPDATE "InventoryItem" SET quantity = 1 WHERE "productId" = '${u.productId}'`), /More serial numbers/); await assert.rejects(sql(`INSERT INTO "SerialNumber" ("id", "productId", "code", "status", "inventoryId") SELECT 'x', "productId", 'NEW', 'ON_SHELF', "id" FROM "InventoryItem" WHERE "productId" = '${u.productId}'`), /More serial numbers/)
    await assert.rejects(adjustStock(ME, { unit: u, locationId: 'shop', kind: 'remove', quantity: 1, reason: 'lost', seen: undefined }), key('serials.err.which'))
  }))
  it('only for pieces kept in stock, and stay on while some are on a shelf', inA(async () => {
    assert.throws(() => input('W1', { measure: 'KG' }), key('serials.err.kind')); assert.throws(() => input('W2', { trackInventory: false }), key('serials.err.kind'))
    const u = await phone(1, ['KEEP']), p = await db.product.findUniqueOrThrow({ where: { id: u.productId } }); await assert.rejects(updateProduct(p.id, input(p.sku, { serials: false }), p.updatedAt.toISOString()), key('serials.err.inUse'))
    await assert.rejects(sql(`UPDATE "Product" SET "trackInventory" = false WHERE id = '${p.id}'`), /Product_serials/)
  }))
  it('an invoice says each piece; voiding and crediting bring them back', inA(async () => {
    const u = await phone(4, ['I1', 'I2', 'I3']), who = await customer()
    await assert.rejects(invoice(who, [line(u, 2)]), key('serials.err.count')); await assert.rejects(invoice(who, [line(u, 2, ['I1'])]), key('serials.err.count')); assert.equal(await onHand(u), 4)
    // I4 was never written down: it is now.
    const a = await invoice(who, [line(u, 3, ['i1', 'I2', 'I4'])]); assert.deepEqual(await state(u), { I1: 'SOLD', I2: 'SOLD', I3: 'shop', I4: 'SOLD' }); assert.equal(await onHand(u), 1); assert.deepEqual((await invoicePage(a.id))!.lines[0].serials, ['I1', 'I2', 'I4'])
    await assert.rejects(invoice(who, [line(u, 1, ['I1'])]), key('serials.err.SOLD')); await assert.rejects(invoice(who, [line(u, 1, ['I9'])]), key('serials.err.which'), 'the one left has a number')
    const [l] = (await invoicePage(a.id))!.lines, credit = (more: object) => createCreditNote(ME, a.id, { clientRef: ref(), reason: 'came back', goods: true, lines: [{ id: l.id, quantity: 1, ...more }] })
    await assert.rejects(credit({}), key('serials.err.back')); await assert.rejects(credit({ serials: ['I3'] }), key('serials.err.notFrom')); await credit({ serials: ['I2'] }); assert.deepEqual(await state(u), { I1: 'SOLD', I2: 'shop', I3: 'shop', I4: 'SOLD' })
    // Bought again by someone else, then voided whole.
    const b = await invoice(await customer(), [line(u, 1, ['I2'])]); await voidInvoice(ME, b.id, 'by mistake'); assert.equal((await state(u)).I2, 'shop')
    const s = await db.serialNumber.findFirstOrThrow({ where: { productId: u.productId, code: 'I2' } }), page = (await serialPage(s.id))!; assert.deepEqual(page.serial.events.map(e => e.kind), ['ADDED', 'SOLD', 'BACK', 'SOLD', 'BACK']); assert.equal(page.docs.get(`invoice:${a.id}`)?.number, a.number)
    const list = await serialList({ q: 'i1', state: 'SOLD', productId: u.productId, page: 1, size: 50 }); assert.deepEqual(list.rows.map(r => [r.code, r.customerId]), [['I1', who]])
  }))
  it('two invoices at once never sell one piece twice', inA(async () => {
    const u = await phone(3, ['T1']), who = await Promise.all([customer(), customer(), customer()]), all = await Promise.allSettled(who.map(w => invoice(w, [line(u, 1, ['T1'])]))); assert.equal(all.filter(x => x.status === 'fulfilled').length, 1); assert.equal(await onHand(u), 2)
  }))
  it('a delivery keeps its pieces until it arrives, or gives them back', inA(async () => {
    const u = await phone(3, ['D1', 'D2', 'D3']), who = await customer(), order = (await saveSale(ME, 'ORDER', { clientRef: ref(), customerId: who, locationId: 'shop', confirm: true, total: 2220, lines: [line(u, 2)] })).order, id = (await orderPage('ORDER', order.id))!.lines[0].id
    const send = (serials: string[]) => sendDelivery(ME, { orderId: order.id, clientRef: ref(), lines: [{ id, quantity: serials.length || 1, serials }] })
    await assert.rejects(send([]), key('serials.err.count')); const d = (await send(['D1'])).delivery; assert.deepEqual(await state(u), { D1: 'shop*', D2: 'shop', D3: 'shop' })
    await assert.rejects(invoice(who, [line(u, 1, ['D1'])]), key('serials.err.held')); assert.deepEqual(await onShelf({ ...u, locationId: 'shop' }), ['D2', 'D3'])
    await deliveryBack(ME, d.id, 'nobody home'); assert.equal((await state(u)).D1, 'shop')
    const e = (await send(['D1', 'D2'])).delivery, { invoice: made } = await deliveryArrived(ME, e.id, {}); assert.deepEqual(await state(u), { D1: 'SOLD', D2: 'SOLD', D3: 'shop' }); assert.deepEqual((await invoicePage(made!.id))!.lines[0].serials, ['D1', 'D2'])
  }))
  it('come in with a purchase, move between locations, and go back to the supplier', inA(async () => {
    const u = await phone(0), o = await saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 11, lines: [{ ...u, quantity: 4, unitCost: 500 }] }), p = await placeOrder(o.id, o.updatedAt.toISOString()), [item] = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: o.id } })
    const take = (serials: string[]) => receiveOrder(ME, o.id, { seen: p.updatedAt.toISOString(), lines: [{ id: item.id, quantity: 4, serials }] })
    await assert.rejects(take(['P1', 'P2', 'P3', 'P4', 'P5']), key('serials.err.count')); const { receipt } = await take(['P1', 'P2', 'P3', 'P4']); assert.equal(Object.keys(await state(u)).length, 4)
    const move = async () => { const t = await saveTransfer(null, { fromId: 'shop', toId: 'depot', notes: '', lines: [{ ...u, quantity: 2 }] }); return db.inventoryTransfer.findUniqueOrThrow({ where: { id: t.id }, include: { items: true } }) }, unit = `${u.productId}:`
    const t = await move(); await assert.rejects(sendTransfer(ME, t.id, t.updatedAt.toISOString()), key('serials.err.which')); const sent = await sendTransfer(ME, t.id, t.updatedAt.toISOString(), { [unit]: ['P1', 'P2'] }); assert.deepEqual(await state(u), { P1: 'AWAY', P2: 'AWAY', P3: 'shop', P4: 'shop' })
    const got = (lost?: object) => receiveTransfer(ME, t.id, { [t.items[0].id]: 1 }, sent.updatedAt.toISOString(), lost); await assert.rejects(got(), key('serials.err.back')); await assert.rejects(got({ [unit]: ['P3'] }), key('serials.err.notFrom')); await got({ [unit]: ['P2'] }); assert.deepEqual(await state(u), { P1: 'depot', P2: 'OFF', P3: 'shop', P4: 'shop' })
    const c = await move(), away = await sendTransfer(ME, c.id, c.updatedAt.toISOString(), { [unit]: ['P3', 'P4'] }); await cancelTransfer(ME, c.id, away.updatedAt.toISOString()); assert.equal((await state(u)).P4, 'shop')
    const bill = await db.supplierBill.findFirstOrThrow({ where: { receiptId: receipt.id }, include: { lines: true } }), send = (serials: string[]) => returnGoods(ME, bill.id, { clientRef: ref(), reason: 'broken', refundAmount: 0, lines: [{ id: bill.lines[0].id, quantity: 1, serials }] })
    await assert.rejects(send([]), key('serials.err.count')); await assert.rejects(send(['P1']), key('serials.err.ON_SHELF')); await send(['P4']); assert.equal((await state(u)).P4, 'OFF')
  }))
  it('taken off by hand with its piece or alone; a mistake can be deleted, a sold one not', inA(async () => {
    const u = await phone(3, ['O1', 'O2', 'O3']), id = async (code: string) => (await db.serialNumber.findFirstOrThrow({ where: { productId: u.productId, code } })).id
    assert.deepEqual(await diff(async () => { await removeSerial(ME, await id('O1'), { reason: 'fell', stock: true }) }), { stock: -400, stock_adjustments: 400 }); assert.equal(await onHand(u), 2); await removeSerial(ME, await id('O2'), { reason: 'wrong label', stock: false }); assert.equal(await onHand(u), 2)
    await assert.rejects(removeSerial(ME, await id('O1'), { reason: 'again', stock: true }), key('serials.err.notThere')); const o3 = await id('O3'); await deleteSerial(o3); assert.deepEqual(await state(u), { O1: 'OFF', O2: 'OFF' }); await assert.rejects(deleteSerial(o3), key('serials.err.gone'))
    await addSerials(ME, { unit: u, locationId: 'shop', codes: ['O2', 'O4'] }); await assert.rejects(deleteSerial(await id('O2')), key('serials.err.used'))
  }))
  it('at the till: scanned, sold, brought back; a late sale is told, not refused', inA(async () => {
    const role = await db.staffRole.create({ data: { name: 'Till', permissions: ['pos.sell'] } }), person = await db.user.create({ data: { name: 'Seller', email: 's@till.example', role: 'SUPPORT', staffRoleId: role.id } }), who = { id: person.id, name: person.name, role: person.role, permissions: ['pos.sell'] } as Parameters<typeof openShift>[0]
    const { shift } = await openShift(who, { clientRef: ref(), registerId: (await saveRegister(null, { name: 'One', locationId: 'shop' })).id, usd: 0, lbp: 0 }), u = await phone(5, ['K1', 'K2', 'K3', 'K4'])
    const [found] = await findItems('k1', 'shop'); assert.deepEqual([found.productId, found.exact, found.serial, found.serials], [u.productId, true, 'K1', true]); assert.deepEqual((await tillItems('K2', '', 'shop')).map(i => [i.serial, i.serials]), [['K2', true]]); assert.equal((await findItems('K1', 'shop')).length, 1)
    const cart = (quantity: number, serials: string[], more: object = {}) => ({ clientRef: ref(), rate: RATE, total: quantity * 1110, paid: { CASH: quantity * 1110 }, lines: [{ ...u, measure: 'PIECE', pack: null, quantity, unitPrice: 1110, serials }], ...more })
    await assert.rejects(createSale(who, cart(2, ['K1'])), key('serials.err.count')); const { sale } = await createSale(who, cart(2, ['K1', 'K2'])); assert.deepEqual(await state(u), { K1: 'SOLD', K2: 'SOLD', K3: 'shop', K4: 'shop' })
    const f = (await returnable(sale.id))!, back = (more: object) => createReturn(who, sale.id, { clientRef: ref(), reason: 'broken', method: 'CASH', rate: RATE, total: 1110, lines: [{ id: f.lines[0].id, quantity: 1, ...more }] })
    await assert.rejects(back({ goods: true }), key('serials.err.back')); await back({ goods: false, serials: ['K1'] }); await back({ goods: true }); assert.deepEqual(await state(u), { K1: 'OFF', K2: 'shop', K3: 'shop', K4: 'shop' })
    const offline = { offline: { madeAt: new Date(Date.now() - 60_000).toISOString(), shiftId: shift.id, vatBps: 1100, included: true, step: 1000 } }, late = (await createSale(who, cart(2, ['K1', 'K3'], offline))).sale
    assert.ok(JSON.stringify(late.toCheck).includes('"serial"') && JSON.stringify(late.toCheck).includes('K1')); assert.equal((await state(u)).K3, 'SOLD'); const left = await onHand(u); assert.equal(left, 2)
    // Everything left has a number: a late sale that names none is kept, takes none, and is told.
    const bare = (await createSale(who, cart(1, [], offline))).sale; assert.ok(JSON.stringify(bare.toCheck).includes('"serial"')); assert.equal(await onHand(u), 2)
  }))
})

describe('debit notes', () => {
  it('to a customer: owed, paid and posted like an invoice, with numbers of its own', inA(async () => {
    const who = await customer(), first = await invoice(who, [{ productId: null as unknown as string, variantId: null, quantity: 1, unitPrice: 1110, vat: true, serials: undefined, description: 'Work' } as never])
    const debit = (more: object = {}) => createInvoice(ME, { kind: 'DEBIT_NOTE', forInvoiceId: first.id, clientRef: ref(), customerId: who, lines: [{ description: 'Price was too low', quantity: 1, unitPrice: 555, vat: true }], total: 555, notes: 'wrong price', ...more })
    await assert.rejects(debit({ notes: '' }), UserError); await assert.rejects(debit({ customerId: await customer() }), key('invoices.err.gone')); const u = await phone(1); await assert.rejects(debit({ lines: [line(u, 1)], total: 1110 }), key('debits.err.goods'))
    let id = ''; assert.deepEqual(await diff(async () => { const { invoice: d } = await debit(); id = d.id; assert.match(d.number, /^DB-\d{5}$/) }), { receivable: 555, sales: -500, tax: -55 })
    assert.equal((await owedBy(db, who)).owed, 1665); assert.equal((await invoicePage(id))!.forInvoice?.id, first.id); assert.deepEqual((await invoicePage(first.id))!.debits.map(d => d.id), [id])
    const list = async (kind?: 'DEBIT_NOTE') => (await invoiceList({ kind, q: '', customerId: who, view: 'all', today: '2030-01-01', page: 1, size: 50 })).rows.length; assert.deepEqual([await list(), await list('DEBIT_NOTE')], [2, 1])
    await voidInvoice(ME, id, 'not needed'); assert.equal((await owedBy(db, who)).owed, 1110)
  }))
  it('to a supplier: off their bill, its VAT too, never more than the bill', inA(async () => {
    const { bill } = await createBill(ME, { clientRef: ref(), supplierId: 'sup', lines: [{ description: 'Rent', quantity: 1, unitCost: 1000 }], vatAmount: 110, vatPercent: 11, total: 1110 }), debit = (amount: number, more: object = {}) => debitBill(ME, bill.id, { clientRef: ref(), amount, reason: 'wrong price', ...more })
    await assert.rejects(debit(1111), key('debits.err.more')); await assert.rejects(debit(0), UserError)
    const again = ref(); assert.deepEqual(await diff(async () => { const { note } = await debit(222, { clientRef: again }); assert.match(note.number, /^SDN-\d{5}$/); assert.equal(note.vatAmount, 22); assert.equal((await debit(222, { clientRef: again })).again, true) }), { payable: 222, supplier_costs: -200, vat_input: -22 })
    const page = (await billPage(bill.id))!; assert.equal(page.paid, 222); assert.equal((await supplierDebits(bill.number, 1)).rows.length, 1)
    await assert.rejects(returnGoods(ME, bill.id, { clientRef: ref(), reason: 'all of it', refundAmount: 0, lines: [{ id: page.lines[0].id, quantity: 1 }] }), key('debits.err.more'))
    // Two at once never take off more than is left; the last takes the last cent of VAT.
    const both = await Promise.allSettled([debit(888), debit(888)]); assert.equal(both.filter(b => b.status === 'fulfilled').length, 1); assert.equal((await db.supplierReturn.aggregate({ where: { billId: bill.id }, _sum: { vatAmount: true } }))._sum.vatAmount, 110)
  }))
})

describe('printed documents', () => {
  const save = (more: object) => savePaper({ kind: 'customerInvoice', prefix: 'INV', next: 1, ...more })
  it('numbers go on, start as the company likes, and are never given twice', inA(async () => {
    const next = async (kind: string) => (await paperList()).find(p => p.kind === kind)!.next, now = await next('customerInvoice')
    await assert.rejects(save({ next: now - 1 }), key('papers.err.back')); await assert.rejects(save({ prefix: 'in v', next: now }), key('papers.err.prefix'))
    for (const prefix of ['CN', 'S', 'BILL', 'DB']) await assert.rejects(save({ prefix, next: now }), key('papers.err.taken')); await assert.rejects(savePaper({ kind: 'tillSale', prefix: 'X', next: 1 }), UserError)
    await save({ prefix: 'f-26-', next: 500, title: 'Bill of sale', noteAr: '\u0634\u0643\u0631\u0627', signatures: true }); const who = await customer(), text = [{ productId: undefined, variantId: null, description: 'Work', quantity: 1, unitPrice: 100, vat: false } as never]
    assert.equal((await invoice(who, text, { total: 100 })).number, 'F-26-00500'); assert.equal(await next('customerInvoice'), 501); assert.equal((await paperOf('customerInvoice'))?.title, 'Bill of sale')
    // Someone with a link sees them too.
    const shown = await db.customerInvoice.findFirstOrThrow({ where: { number: 'F-26-00500' } }); assert.equal((await linkPage({ kind: 'invoice', id: shown.id, version: shown.linkVersion }, ''))!.own?.title, 'Bill of sale')
    // Back to the usual: the count goes on. What it used stays its own.
    await save({ prefix: 'INV', next: 501 }); assert.equal((await invoice(who, text, { total: 100 })).number, 'INV-00501'); await assert.rejects(savePaper({ kind: 'debitNote', prefix: 'F-26', next: 100 }), key('papers.err.taken'))
    const both = await Promise.allSettled(['salesQuote', 'creditNote'].map(kind => savePaper({ kind, prefix: 'SAME', next: 9000 }))); assert.equal(both.filter(b => b.status === 'fulfilled').length, 1)
  }))
  it('a size and a colour that can be read', inA(async () => {
    await assert.rejects(savePaperLook({ paperSize: 'A4', paperColor: '#ffff00', paperLogo: true }), key('papers.err.color')); await assert.rejects(savePaperLook({ paperSize: 'A3', paperColor: '#000000' }), UserError)
    assert.deepEqual(await savePaperLook({ paperSize: 'A5', paperColor: '#1F5FBF', paperLogo: false }), { paperSize: 'A5', paperColor: '#1f5fbf', paperLogo: false })
  }))
})

it('company B reaches none of it', async () => {
  const theirs = await runAsCompany(world.a, async () => { const u = await phone(1, ['SECRET-1']); return { u, serial: (await db.serialNumber.findFirstOrThrow({ where: { code: 'SECRET-1' } })).id, bill: (await db.supplierBill.findFirstOrThrow()).id, invoice: (await db.customerInvoice.findFirstOrThrow({ where: { kind: 'DEBIT_NOTE' } })) } })
  await runAsCompany(world.b, async () => {
    assert.equal(await serialPage(theirs.serial), null); assert.equal((await serialList({ q: '', state: '', page: 1, size: 50 })).total, 0); assert.deepEqual(await onShelf({ ...theirs.u, locationId: 'shop' }), []); assert.deepEqual(await findItems('SECRET-1', 'shop'), []); assert.deepEqual(await missingSerials(), [])
    await assert.rejects(removeSerial(ME, theirs.serial, { reason: 'reaching', stock: true }), key('serials.err.gone')); await assert.rejects(deleteSerial(theirs.serial), key('serials.err.gone')); await assert.rejects(addSerials(ME, { unit: theirs.u, locationId: 'shop', codes: ['x'] }), UserError)
    await assert.rejects(debitBill(ME, theirs.bill, { clientRef: ref(), amount: 1, reason: 'reaching' }), key('bills.err.gone')); assert.equal((await supplierDebits('', 1)).rows.length, 0); assert.equal(await invoicePage(theirs.invoice.id), null)
    const own = (await db.customer.create({ data: { name: 'Own', code: 'OWN' } })).id; await assert.rejects(createInvoice(ME, { kind: 'DEBIT_NOTE', forInvoiceId: theirs.invoice.forInvoiceId, clientRef: ref(), customerId: own, lines: [{ description: 'x', quantity: 1, unitPrice: 100 }], total: 100, notes: 'reaching' }), key('invoices.err.gone'))
    assert.ok((await paperList()).every(p => p.prefix === p.usual)); assert.equal(await paperOf('customerInvoice'), null); assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } })).paperSize, 'A4')
  })
  await runAsCompany(world.a, async () => { assert.equal((await db.serialNumber.findUniqueOrThrow({ where: { id: theirs.serial } })).status, 'ON_SHELF') })
})
