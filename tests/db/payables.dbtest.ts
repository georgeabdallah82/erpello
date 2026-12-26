import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import { admin, emptyDatabase, twoCompanies } from './setup'
import { balances, leftOut, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday, day } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { addDays } from '@/lib/payables'
import { balanceOf, billList, billPage, createBill, owedList, recordPayment, returnGoods, supplierStatement, voidBill, voidPayment } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { adjustStock, type Unit } from '@/lib/stock'
import { deleteSupplier } from '@/lib/suppliers'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const sql = (q: string) => admin(q, world.a.databaseUrl)
const ref = () => crypto.randomUUID()
// Every test has a supplier of its own.
const supplier = async (name: string, paymentDays = 0) => (await db.supplier.create({ data: { name, paymentDays } })).id
const line = (unitCost: number, quantity = 1, description = 'Transport') => ({ description, quantity, unitCost })
const bill = async (supplierId: string, unitCost: number, issuedOn?: string, more: object = {}) => (await createBill(ME, { clientRef: ref(), supplierId, issuedOn, lines: [line(unitCost)], ...more })).bill
const pay = async (supplierId: string, amount: number, more: object = {}) => (await recordPayment(ME, { clientRef: ref(), supplierId, amount, method: 'CASH', ...more })).payment
const states = async (supplierId: string) => { const { rows } = await billList({ q: '', supplierId, view: 'all', today: await companyToday(), page: 1, size: 50 }); return Object.fromEntries(rows.map(r => [r.total, [r.paid, r.status]])) }
const make = async (sku: string): Promise<Unit> => ({ productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE' }))).id, variantId: null })
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { ...u, locationId: 'shop' } }))?.quantity ?? 0
// Goods ordered and received: [unit, quantity, cost, lot].
async function deliver(supplierId: string, goods: [Unit, number, number, string?][], more: object = {}) {
  const o = await saveOrder(ME, null, { supplierId, locationId: 'shop', vatPercent: 11, lines: goods.map(([u, quantity, unitCost]) => ({ ...u, quantity, unitCost })) }), placed = await placeOrder(o.id, o.updatedAt.toISOString()), items = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: o.id } })
  return receiveOrder(ME, o.id, { seen: placed.updatedAt.toISOString(), lines: goods.map(([u, quantity, , lot]) => ({ id: items.find(i => i.productId === u.productId)!.id, quantity, lot })), ...more })
}
const back = async (billId: string, counts: Record<string, number>, more: object = {}) => { const { lines } = (await billPage(billId))!; return (await returnGoods(ME, billId, { clientRef: ref(), reason: 'broken', lines: Object.entries(counts).map(([name, quantity]) => ({ id: lines.find(l => l.description === name)!.id, quantity })), ...more })).goods }
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }

describe('bills', () => {
  it('a bill gets the next number, the supplier’s days to pay and its VAT; the same save twice makes one', inA(async () => {
    const s = await supplier('Terms', 30), input = { clientRef: ref(), supplierId: s, issuedOn: '2026-11-10', reference: ' T-9 ', vatAmount: 220, lines: [line(500, 4)] }, { bill: x, again } = await createBill(ME, input)
    assert.match(x.number, /^BILL-\d{5}$/); assert.deepEqual([x.total, x.vatAmount, x.reference, day(x.issuedOn), day(x.dueOn), again], [2220, 220, 'T-9', '2026-11-10', '2026-12-10', false])
    const twice = await createBill(ME, input); assert.deepEqual([twice.bill.id, twice.again], [x.id, true])
    const same = { ...input, clientRef: ref() }, both = await Promise.all([1, 2, 3, 4, 5].map(() => createBill(ME, same))); assert.equal(new Set(both.map(b => b.bill.id)).size, 1); assert.equal(both.filter(b => !b.again).length, 1)
    const many = await Promise.all([1, 2, 3, 4, 5].map(() => bill(s, 100))); assert.equal(new Set(many.map(b => b.number)).size, 5)
  }))
  it('refuses what a bill can’t be', inA(async () => {
    const s = await supplier('Strict'), ok = { clientRef: ref(), supplierId: s, lines: [line(100)] }, no = (more: object, k: string) => assert.rejects(createBill(ME, { ...ok, ...more }), key(k), k)
    await no({ supplierId: 'x' }, 'suppliers.err.choose'); await no({ lines: [] }, 'bills.err.empty'); await no({ lines: Array(101).fill(line(1)) }, 'bills.err.tooMany'); await no({ lines: [line(100, 1, ' ')] }, 'bills.err.description'); await no({ lines: [line(1.5)] }, 'bills.err.amount'); await no({ lines: [line(-5)] }, 'bills.err.amount'); await no({ lines: [line(5, 0)] }, 'stock.err.quantity')
    await no({ lines: [line(0)] }, 'bills.err.total'); await no({ lines: [line(1_000_000_000, 2)] }, 'bills.err.total'); await no({ issuedOn: addDays(await companyToday(), 1) }, 'bills.err.future'); await no({ issuedOn: '2026-05-10', dueOn: '2026-05-09' }, 'bills.err.due'); await no({ clientRef: '' }, 'error.invalid')
    await db.supplier.update({ where: { id: s }, data: { active: false } }); await no({}, 'suppliers.err.off'); assert.equal(await db.supplierBill.count({ where: { supplierId: s } }), 0)
  }))
  it('a delivery makes its bill, at what arrived, on the day it came; a free one makes none', inA(async () => {
    const s = await supplier('Goods', 15), x = await make('P1'), { receipt, bill: b } = await deliver(s, [[x, 7, 333]], { receivedOn: '2026-10-01', reference: 'INV-1' }), page = (await billPage(b!.id))!
    assert.deepEqual([b!.total, b!.vatAmount, b!.reference, day(b!.issuedOn), day(b!.dueOn), b!.receiptId], [2587, 256, 'INV-1', '2026-10-01', '2026-10-16', receipt.id]); assert.deepEqual(page.lines.map(l => [l.description, l.quantity, l.unitCost, l.total]), [['Item P1', 7, 333, 2331]]); assert.equal(page.receipt!.number, receipt.number)
    assert.equal((await deliver(s, [[x, 1, 0]])).bill, null)
    await assert.rejects(voidBill(ME, b!.id, 'a mistake'), key('bills.err.delivery')); await assert.rejects(sql(`UPDATE "SupplierBill" SET "voidedAt" = now(), "voidReason" = 'xxx' WHERE id = '${b!.id}'`), /delivery is never voided/)
    await assert.rejects(sql(`INSERT INTO "SupplierBill" (id, number, "supplierId", source, "purchaseOrderId", "receiptId", currency, total, "issuedOn", "dueOn") VALUES ('two', 'TWO', '${s}', 'PURCHASE_ORDER', '${b!.purchaseOrderId}', '${receipt.id}', 'USD', 5, now(), now())`), /receiptId_key/)
    await assert.rejects(deleteSupplier(s), key('suppliers.err.used'))
  }))
  it('voiding keeps the bill, and its payment then pays the others; a second void is refused', inA(async () => {
    const s = await supplier('Voider'), a = await bill(s, 3000, '2026-09-01'), b = await bill(s, 1000, '2026-09-03'); await pay(s, 3000, { billId: a.id }); assert.deepEqual(await states(s), { 3000: [3000, 'PAID'], 1000: [0, 'OPEN'] })
    await assert.rejects(voidBill(ME, a.id, ' x '), key('bills.err.reason')); await voidBill(ME, a.id, 'entered twice'); assert.deepEqual(await states(s), { 3000: [0, 'VOID'], 1000: [1000, 'PAID'] }); assert.deepEqual(await balanceOf(db, s), { owed: 0, ahead: 2000 })
    await assert.rejects(voidBill(ME, a.id, 'again'), key('bills.err.voided')); await assert.rejects(pay(s, 100, { billId: a.id, ahead: true }), key('bills.err.voided')); assert.equal((await billPage(b.id))!.paid, 1000)
  }))
})
describe('payments', () => {
  it('one with no bill pays the oldest first; one that names a bill pays that, and what is left the oldest', inA(async () => {
    const s = await supplier('Order'); await bill(s, 5000, '2026-08-10'); await bill(s, 3000, '2026-08-01'); await pay(s, 4000); assert.deepEqual(await states(s), { 3000: [3000, 'PAID'], 5000: [1000, 'PART_PAID'] })
    const t = await supplier('Named'); await bill(t, 3000, '2026-08-01'); const late = await bill(t, 5000, '2026-08-10'); await pay(t, 6000, { billId: late.id }); assert.deepEqual(await states(t), { 3000: [1000, 'PART_PAID'], 5000: [5000, 'PAID'] })
  }))
  it('more than is owed needs “paying ahead”, and the next bill uses it up', inA(async () => {
    const s = await supplier('Ahead'); await bill(s, 3000, '2026-08-01'); await assert.rejects(pay(s, 5000), key('bills.err.more')); await pay(s, 5000, { ahead: true }); assert.deepEqual(await balanceOf(db, s), { owed: 0, ahead: 2000 })
    await bill(s, 2500, '2026-08-02'); assert.deepEqual(await balanceOf(db, s), { owed: 500, ahead: 0 }); assert.deepEqual(await states(s), { 3000: [3000, 'PAID'], 2500: [2000, 'PART_PAID'] })
  }))
  it('two people paying the whole balance at once: one is recorded; a repeated save is recorded once', inA(async () => {
    const s = await supplier('Race'); await bill(s, 3000); const both = await Promise.allSettled([pay(s, 3000), pay(s, 3000)]); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.ok(key('bills.err.more')((both.find(r => r.status === 'rejected') as PromiseRejectedResult).reason))
    await bill(s, 1000); const input = { clientRef: ref(), supplierId: s, amount: 400, method: 'CHEQUE' }, saved = await Promise.all([1, 2, 3].map(() => recordPayment(ME, input))); assert.equal(new Set(saved.map(r => r.payment.id)).size, 1); assert.equal(await db.supplierPayment.count({ where: { supplierId: s } }), 2)
  }))
  it('refuses another supplier’s bill, an unknown method, nothing, and tomorrow', inA(async () => {
    const s = await supplier('Mine'), other = await supplier('Other'), theirs = await bill(other, 1000); await bill(s, 1000)
    await assert.rejects(pay(s, 500, { billId: theirs.id }), key('bills.err.gone')); await assert.rejects(pay(s, 500, { method: 'RETURN' }), key('bills.err.method')); await assert.rejects(pay(s, 0), key('bills.err.amount')); await assert.rejects(pay(s, 500, { paidOn: addDays(await companyToday(), 1) }), key('bills.err.future'))
  }))
  it('voiding one makes it owed again; the database refuses deleting anything or changing its money', inA(async () => {
    const s = await supplier('Undo'), b = await bill(s, 1000), p = await pay(s, 1000); await voidPayment(ME, p.id, 'wrong supplier'); assert.deepEqual(await balanceOf(db, s), { owed: 1000, ahead: 0 }); await assert.rejects(voidPayment(ME, p.id, 'again'), key('bills.err.voided'))
    for (const q of [`DELETE FROM "SupplierBill" WHERE id = '${b.id}'`, `DELETE FROM "SupplierBillLine" WHERE "billId" = '${b.id}'`, `DELETE FROM "SupplierPayment" WHERE id = '${p.id}'`]) await assert.rejects(sql(q), /never deleted/)
    const other = await supplier('Undo 2'); for (const q of [`UPDATE "SupplierBill" SET total = 5 WHERE id = '${b.id}'`, `UPDATE "SupplierBill" SET "supplierId" = '${other}' WHERE id = '${b.id}'`, `UPDATE "SupplierBillLine" SET quantity = 2, total = 2000 WHERE "billId" = '${b.id}'`, `UPDATE "SupplierPayment" SET notes = 'x' WHERE id = '${p.id}'`]) await assert.rejects(sql(q), /cannot change|cannot be changed/)
  }))
})
describe('returns', () => {
  it('takes the goods off the shelf and out of their own lot, their share of the VAT, and what is owed', inA(async () => {
    const s = await supplier('Back'), x = await make('R1'); await deliver(s, [[x, 5, 500, 'OLD']]); const { bill: b } = await deliver(s, [[x, 10, 500, 'NEW']]); await adjustStock(ME, { unit: x, locationId: 'shop', kind: 'add', quantity: 3, reason: 'found some', seen: undefined })
    const owed = (await balanceOf(db, s)).owed, r = await back(b!.id, { 'Item R1': 4 }); assert.deepEqual([r.total, r.vatAmount, r.refundAmount], [2220, 220, 0]); assert.equal(await onHand(x), 14); assert.equal((await balanceOf(db, s)).owed, owed - 2220)
    assert.deepEqual((await db.stockBatch.findMany({ where: { productId: x.productId }, orderBy: { lot: 'asc' } })).map(l => [l.lot, l.remaining]), [['NEW', 6], ['OLD', 5]])
    const move = await db.inventoryMovement.findFirstOrThrow({ where: { referenceId: `supplierreturn:${r.id}` } }); assert.deepEqual([move.type, move.quantity, move.unitCost, move.reason], ['RETURN', -4, 500, 'broken'])
    const page = (await billPage(b!.id))!; assert.deepEqual([page.paid, page.status, page.lines[0].left, page.payments[0].method], [2220, 'PART_PAID', 6, 'RETURN']); await assert.rejects(voidPayment(ME, page.payments[0].id, 'no'), key('bills.err.reason')); await assert.rejects(voidPayment(ME, page.payments[0].id, 'not this'), key('bills.err.credit'))
  }))
  it('never more than was billed, also when two people return at once; the last one gets exactly the VAT that is left', inA(async () => {
    const s = await supplier('Limit'), x = await make('R2'), { bill: b } = await deliver(s, [[x, 3, 333]]); await assert.rejects(back(b!.id, { 'Item R2': 4 }), key('bills.err.left'))
    const two = await Promise.allSettled([back(b!.id, { 'Item R2': 2 }), back(b!.id, { 'Item R2': 2 })]); assert.equal(two.filter(r => r.status === 'fulfilled').length, 1); await back(b!.id, { 'Item R2': 1 })
    const all = await db.supplierReturn.findMany({ where: { billId: b!.id } }); assert.equal(all.reduce((n, r) => n + r.total, 0), b!.total); assert.equal(all.reduce((n, r) => n + r.vatAmount, 0), b!.vatAmount); assert.equal(await onHand(x), 0); assert.deepEqual(await balanceOf(db, s), { owed: 0, ahead: 0 })
  }))
  it('money paid back leaves only the rest as credit; too much, no reason, nothing chosen or goods already gone are refused and change nothing', inA(async () => {
    const s = await supplier('Refund'), x = await make('R3'), { bill: b } = await deliver(s, [[x, 10, 100]]), before = await balanceOf(db, s); await adjustStock(ME, { unit: x, locationId: 'shop', kind: 'remove', quantity: 6, reason: 'sold them', seen: undefined })
    await assert.rejects(back(b!.id, { 'Item R3': 5 }), key('stock.err.short')); await assert.rejects(back(b!.id, { 'Item R3': 2 }, { refundAmount: 223, refundMethod: 'CASH' }), key('bills.err.refund')); await assert.rejects(back(b!.id, { 'Item R3': 2 }, { refundAmount: 100 }), key('bills.err.method')); await assert.rejects(back(b!.id, { 'Item R3': 2 }, { reason: 'x' }), key('bills.err.why')); await assert.rejects(back(b!.id, { 'Item R3': 0 }), key('bills.err.nothing'))
    assert.deepEqual([await onHand(x), await balanceOf(db, s), await db.supplierReturn.count({ where: { billId: b!.id } })], [4, before, 0])
    await back(b!.id, { 'Item R3': 2 }, { refundAmount: 100, refundMethod: 'CASH' }); assert.equal((await balanceOf(db, s)).owed, before.owed - 122); await back(b!.id, { 'Item R3': 1 }, { refundAmount: 111, refundMethod: 'BANK_TRANSFER' }); assert.equal((await balanceOf(db, s)).owed, before.owed - 122)
    assert.equal(await db.supplierPayment.count({ where: { billId: b!.id } }), 1, 'paid back in full leaves no credit')
  }))
  it('a bill entered by hand moves no stock; one with returns can’t be voided; the same return twice is one; a return never changes', inA(async () => {
    const s = await supplier('Service'), b = await bill(s, 2000), { lines } = (await billPage(b.id))!, input = { clientRef: ref(), reason: 'half done', lines: [{ id: lines[0].id, quantity: 1 }] }, saved = await Promise.all([returnGoods(ME, b.id, input), returnGoods(ME, b.id, input)])
    assert.equal(saved[0].goods.id, saved[1].goods.id); assert.equal(saved[0].goods.locationId, null); await assert.rejects(voidBill(ME, b.id, 'mistake'), key('bills.err.returned')); await assert.rejects(sql(`UPDATE "SupplierReturn" SET reason = 'other' WHERE "billId" = '${b.id}'`), /never changed/)
    const v = await bill(s, 500), line = (await billPage(v.id))!.lines[0].id; await voidBill(ME, v.id, 'mistake'); await assert.rejects(returnGoods(ME, v.id, { ...input, clientRef: ref(), lines: [{ id: line, quantity: 1 }] }), key('bills.err.voided')); await assert.rejects(returnGoods(ME, b.id, { ...input, clientRef: ref(), lines: [{ id: line, quantity: 1 }] }), key('error.invalid'))
  }))
})
describe('what is owed', () => {
  it('says how late each supplier’s bills are, by supplier and in the list', inA(async () => {
    const today = await companyToday(), s = await supplier('Aging'), due = async (amount: number, late: number) => { const on = addDays(today, -late); await bill(s, amount, addDays(today, -200), { dueOn: on }) }
    for (const [amount, late] of [[1, 0], [10, 1], [100, 30], [1000, 31], [10_000, 60], [100_000, 90], [1_000_000, 91]] as const) await due(amount, late)
    const x = (await owedList(today)).find(r => r.id === s)!; assert.deepEqual([x.owed, x.notDue, x.d30, x.d60, x.d90, x.older, x.bills, day(x.nextDue!)], [1_111_111, 1, 110, 11_000, 100_000, 1_000_000, 7, addDays(today, -91)])
    const list = (view: 'open' | 'overdue' | 'paid' | 'void', more: object = {}) => billList({ q: '', supplierId: s, view, today, page: 1, size: 50, ...more }); assert.equal((await list('open')).total, 7); assert.deepEqual((await list('overdue')).rows.map(r => r.total), [1_000_000, 100_000, 10_000, 1000, 100, 10]); assert.equal((await list('paid')).total, 0)
    const second = await list('open', { page: 9, size: 3 }); assert.deepEqual([second.page, second.rows.length], [3, 1]); assert.equal((await billList({ q: 'agin', supplierId: '', view: 'all', today, page: 1, size: 50 })).total, 7)
    // The parts always add up to the whole.
    for (const r of await owedList(today)) assert.equal(r.notDue + r.d30 + r.d60 + r.d90 + r.older, r.owed, r.name)
    for (const r of await owedList(today)) assert.deepEqual(await balanceOf(db, r.id), { owed: r.owed, ahead: r.ahead }, r.name)
  }))
  it('a statement starts from what was owed before its first day', inA(async () => {
    const s = await supplier('Paper'); await bill(s, 3000, '2026-06-30'); await pay(s, 1000, { paidOn: '2026-07-01' }); const v = await bill(s, 999, '2026-07-02'); await voidBill(ME, v.id, 'typo'); await bill(s, 500, '2026-08-01')
    const x = await supplierStatement(s, new Date('2026-07-01'), new Date('2026-07-31')); assert.deepEqual([x.opening, x.closing, x.lines.map(l => [l.kind, l.balance, l.voided])], [3000, 2000, [['PAYMENT', 2000, false], ['BILL', 2000, true]]])
  }))
})
describe('the books', () => {
  it('a delivery is posted once, by the delivery; its bill adds nothing', inA(async () => {
    const s = await supplier('Post'), x = await make('B1'); let made!: Awaited<ReturnType<typeof deliver>>; assert.deepEqual(await diff(async () => { made = await deliver(s, [[x, 10, 100]]) }), { stock: 1000, vat_input: 110, payable: -1110 }); assert.equal((await syncBooks()).entries, 0)
    assert.deepEqual(await diff(() => pay(s, 1000, { method: 'BANK_TRANSFER' })), { payable: 1000, bank: -1000 }); assert.deepEqual(await diff(() => back(made.bill!.id, { 'Item B1': 3 }, { refundAmount: 33, refundMethod: 'CASH' })), { stock: -300, vat_input: -33, payable: 300, cash: 33 })
    // The shelf and the books agree on this product, and what the books owe is what the suppliers' page says.
    assert.equal(await onHand(x), 7)
  }))
  it('a bill by hand, its payment, and both voided again', inA(async () => {
    const s = await supplier('Hand'); let b!: Awaited<ReturnType<typeof bill>>, p!: Awaited<ReturnType<typeof pay>>
    assert.deepEqual(await diff(async () => { b = await bill(s, 2000, undefined, { vatAmount: 220 }) }), { supplier_costs: 2000, vat_input: 220, payable: -2220 }); assert.deepEqual(await diff(async () => { p = await pay(s, 2220) }), { payable: 2220, cash: -2220 })
    assert.deepEqual(await diff(() => voidPayment(ME, p.id, 'mistake')), { payable: -2220, cash: 2220 }); assert.deepEqual(await diff(() => voidBill(ME, b.id, 'mistake')), { supplier_costs: -2000, vat_input: -220, payable: 2220 }); assert.equal((await syncBooks()).entries, 0)
    // Voided before the night's run ever saw it: nothing to post.
    assert.deepEqual(await diff(async () => { const q = await bill(s, 700); await voidBill(ME, q.id, 'mistake') }), {}); assert.equal(await db.journalEntry.count({ where: { documentKey: `bill:${b.id}` } }), 2)
    const links = await recordLinks([`bill:${b.id}`, `spay:${p.id}`]); assert.deepEqual([...links.values()], [`/admin/bills/${b.id}`, `/admin/payables/${s}`])
  }))
  it('owe the suppliers exactly what the suppliers’ page says', inA(async () => {
    const owed = (await owedList(await companyToday())).reduce((n, r) => n + r.owed - r.ahead, 0); assert.equal((await books()).payable, -owed); assert.equal((await leftOut()).tooLarge, 0)
  }))
  it('a closed month takes no bill, payment or delivery; a bill in it can still be voided, today', inA(async () => {
    const s = await supplier('Closed'), b = await bill(s, 1000, '2026-03-05'), p = await pay(s, 400, { paidOn: '2026-03-06' }); await syncBooks(); await db.accountingPeriodClose.create({ data: { month: '2026-03' } })
    await assert.rejects(bill(s, 100, '2026-03-10'), key('purchases.err.closed')); await assert.rejects(pay(s, 100, { paidOn: '2026-03-10' }), key('purchases.err.closed')); await assert.rejects(sql(`INSERT INTO "SupplierPayment" (id, number, "supplierId", amount, currency, method, "paidOn") VALUES ('c', 'C', '${s}', 5, 'USD', 'CASH', '2026-03-10')`), /closed/)
    await voidPayment(ME, p.id, 'mistake'); await voidBill(ME, b.id, 'mistake'); await syncBooks(); assert.deepEqual((await db.journalEntry.findMany({ where: { documentKey: `bill:${b.id}` }, orderBy: { number: 'asc' } })).map(e => day(e.date)), ['2026-03-05', await companyToday()])
  }))
})
describe('two companies', () => {
  it('nothing of A’s can be read, paid, voided or returned from B', async () => {
    const a = await runAsCompany(world.a, async () => { const s = await supplier('Secret'), b = await bill(s, 1000), p = await pay(s, 100); return { s, b: b.id, p: p.id, line: (await billPage(b.id))!.lines[0].id } })
    await runAsCompany(world.b, async () => {
      assert.equal(await billPage(a.b), null); assert.deepEqual(await owedList(await companyToday()), []); assert.equal((await billList({ q: '', supplierId: '', view: 'all', today: await companyToday(), page: 1, size: 50 })).total, 0); assert.deepEqual((await supplierStatement(a.s, new Date('2020-01-01'), new Date('2030-01-01'))).lines, [])
      await assert.rejects(pay(a.s, 5, { ahead: true }), key('suppliers.err.choose')); await assert.rejects(bill(a.s, 5), key('suppliers.err.choose')); await assert.rejects(voidBill(ME, a.b, 'mistake'), key('bills.err.gone')); await assert.rejects(voidPayment(ME, a.p, 'mistake'), key('bills.err.noPayment')); await assert.rejects(returnGoods(ME, a.b, { clientRef: ref(), reason: 'mine now', lines: [{ id: a.line, quantity: 1 }] }), key('bills.err.gone'))
      const s = await supplier('Secret'), first = await bill(s, 700); assert.equal(first.number, 'BILL-00001'); await assert.rejects(pay(s, 5, { billId: a.b }), key('bills.err.gone')); assert.equal((await recordLinks([`spay:${a.p}`])).size, 0)
    })
    await runAsCompany(world.a, async () => { assert.deepEqual(await balanceOf(db, a.s), { owed: 900, ahead: 0 }) })
  })
})
describe('a company that already had deliveries', () => {
  it('gets a bill for each of them, numbered in order, and the next one follows', async () => {
    const url = await emptyDatabase('older'), dir = 'prisma/migrations', all = readdirSync(dir).filter(d => /^\d/.test(d)).sort(), at = all.indexOf('20270101090000_bills'), run = async (names: string[]) => { for (const n of names) await admin(readFileSync(`${dir}/${n}/migration.sql`, 'utf8'), url) }
    await run(all.slice(0, at))
    await admin(`INSERT INTO "StoreLocation" (id, name, handle, "updatedAt") VALUES ('l', 'L', 'l', now()); INSERT INTO "Supplier" (id, name, "paymentDays") VALUES ('s', 'S', 30); INSERT INTO "Product" (id, name, slug, sku, "basePrice", "updatedAt") VALUES ('p', 'Oil', 'oil', 'OIL', 1, now());
      INSERT INTO "PurchaseOrder" (id, number, "supplierId", "locationId", status, "updatedAt") VALUES ('o', 'PO-1', 's', 'l', 'DRAFT', now()); INSERT INTO "PurchaseOrderItem" (id, "purchaseOrderId", "productId", "quantityOrdered", "unitCost", "totalCost") VALUES ('i', 'o', 'p', 10, 200, 2000); UPDATE "PurchaseOrder" SET status = 'ORDERED' WHERE id = 'o'`, url)
    for (const [id, n, goods, at] of [['r2', 3, 600, '2026-12-02'], ['r1', 5, 1000, '2026-12-01']] as const) await admin(`INSERT INTO "PurchaseReceipt" (id, number, "purchaseOrderId", "receivedOn", reference, "goodsTotal", "vatBps", "vatAmount", "createdAt") VALUES ('${id}', '${id}', 'o', '${at}', 'INV-${id}', ${goods}, 1100, ${goods * 0.11}, '${at}'); INSERT INTO "PurchaseReceiptLine" (id, "receiptId", "orderItemId", "productId", quantity, "unitCost") VALUES ('${id}', '${id}', 'i', 'p', ${n}, 200)`, url)
    await run(all.slice(at))
    assert.deepEqual((await admin(`SELECT b.number, b.total, b."vatAmount" AS vat, b.reference, b."dueOn"::text AS due, l.description, l.quantity FROM "SupplierBill" b JOIN "SupplierBillLine" l ON l."billId" = b.id ORDER BY 1`, url)).map(r => Object.values(r)), [['BILL-00001', 1110, 110, 'INV-r1', '2026-12-31', 'Oil', 5], ['BILL-00002', 666, 66, 'INV-r2', '2027-01-01', 'Oil', 3]])
    assert.equal((await admin(`SELECT value FROM "Counter" WHERE name = 'supplierBill'`, url))[0].value, 2)
  })
})
