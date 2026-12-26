import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { deliveryChoices, landedOf, landedOn } from '@/lib/landed-server'
import { createBill, returnGoods, voidBill } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { adjustStock, type Unit } from '@/lib/stock'
import { costChanges, stockValue } from '@/lib/stock-value'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => {
  await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } })
  for (const [id, name] of [['sup', 'Bekaa Foods'], ['port', 'Port of Beirut']]) await db.supplier.create({ data: { id, name } })
})
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const now = await books(); return Object.fromEntries(Object.keys(now).map(k => [k, now[k] - before[k]] as const).filter(([, n]) => n)) }
// After every test: the books' stock is pieces x cost, to the cent, and a second run posts nothing.
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, async () => { await work(); assert.equal((await books()).stock, (await stockValue({ q: '', at: '', noCost: false }, 1, 1)).totals.value, 'the books and the stock agree'); assert.equal((await syncBooks()).entries, 0) })
const make = async (sku: string, costPrice: number | null = null): Promise<Unit> => ({ productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice, status: 'ACTIVE' }))).id, variantId: null })
const costOf = async (u: Unit) => u.variantId ? (await db.productVariant.findUniqueOrThrow({ where: { id: u.variantId } })).costPrice : (await db.product.findUniqueOrThrow({ where: { id: u.productId } })).costPrice
const change = (unit: Unit, kind: string, quantity: number) => adjustStock(ME, { unit, locationId: 'shop', kind, quantity, reason: 'test change', seen: undefined })
async function deliver(...goods: [Unit, number, number][]) {
  const o = await saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', lines: goods.map(([u, quantity, unitCost]) => ({ ...u, quantity, unitCost })) }), placed = await placeOrder(o.id, o.updatedAt.toISOString()), items = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: o.id } })
  return (await receiveOrder(ME, o.id, { seen: placed.updatedAt.toISOString(), lines: goods.map(([u, quantity]) => ({ id: items.find(i => i.productId === u.productId && i.variantId === u.variantId)!.id, quantity })) })).receipt
}
const input = (amount: number, receipts: string[], by = 'VALUE', more: object = {}) => ({ clientRef: ref(), supplierId: 'port', lines: [{ description: 'Freight', quantity: 1, unitCost: amount }], landed: { by, receipts }, ...more })
const freight = async (...args: Parameters<typeof input>) => (await createBill(ME, input(...args))).bill

describe('freight and customs', () => {
  it('raise the cost of what was delivered, by value or by pieces, without the VAT', inA(async () => {
    const a = await make('L1'), b = await make('L2'), r = await deliver([a, 10, 300], [b, 10, 100])
    assert.deepEqual(await diff(() => freight(1000, [r.id], 'VALUE', { vatAmount: 440 })), { stock: 1000, vat_input: 440, payable: -1440 }); assert.deepEqual([await costOf(a), await costOf(b)], [375, 125])
    assert.deepEqual(await diff(() => freight(1000, [r.id], 'QUANTITY')), { stock: 1000, payable: -1000 }); assert.deepEqual([await costOf(a), await costOf(b)], [425, 175])
    const added = await landedOn([r.id]); assert.deepEqual(added.map(x => [x.supplier, x.amount]), [['Port of Beirut', 1000], ['Port of Beirut', 1000]])
  }))
  it('one bill can be for several deliveries, also of the same item, and of a size', inA(async () => {
    const { id } = await createProduct(readProduct({ name: 'Item L3', sku: 'L3', basePrice: 1000, costPrice: 400, status: 'ACTIVE', variants: ['S', 'M'].map(x => ({ name: x, sku: `L3-${x}`, options: { Size: x } })) })), s = { productId: id, variantId: (await db.productVariant.findFirstOrThrow({ where: { sku: 'L3-S' } })).id }, u = await make('L4')
    const one = await deliver([s, 5, 200]), two = await deliver([s, 5, 200], [u, 10, 100]), bill = await freight(3000, [one.id, two.id])
    assert.deepEqual([await costOf(s), await costOf(u)], [400, 200]); assert.equal(await costOf({ productId: id, variantId: null }), 400, 'the product keeps its own')
    const { rows, stocked } = await landedOf(bill); assert.equal(stocked, 3000); assert.equal(rows.reduce((n, x) => n + x.amount, 0), 3000); assert.equal(rows.length, 3)
    const [line] = (await costChanges({ q: '', productId: u.productId }, 1, 9)).rows; assert.deepEqual([line.source, line.reference, line.billId, line.value], ['landed', bill.number, bill.id, 1000])
  }))
  it('the part of pieces already gone is a cost of what was sold, not of what is left', inA(async () => {
    const u = await make('L5'), r = await deliver([u, 10, 100]); await change(u, 'remove', 6)
    assert.deepEqual(await diff(() => freight(1000, [r.id])), { stock: 400, cogs: 600, payable: -1000 }); assert.equal(await costOf(u), 200)
    // What came first leaves first: only what was delivered later is still there.
    const v = await make('L6'), old = await deliver([v, 10, 100]); await change(v, 'remove', 10); await deliver([v, 10, 100]); assert.deepEqual(await diff(() => freight(500, [old.id])), { cogs: 500, payable: -500 }); assert.equal(await costOf(v), 100)
    const w = await make('L7'), gone = await deliver([w, 3, 100]); await change(w, 'remove', 3); assert.deepEqual(await diff(() => freight(90, [gone.id])), { cogs: 90, payable: -90 })
  }))
  it('what doesn’t divide into whole cents is not lost: the books keep the difference', inA(async () => {
    const u = await make('L8'), r = await deliver([u, 3, 100]); assert.deepEqual(await diff(() => freight(100, [r.id])), { stock: 99, cogs: 1, payable: -100 })
  }))
  it('voiding the bill takes it off again, only from what carried it and is still there', inA(async () => {
    const u = await make('L9'), r = await deliver([u, 10, 100]); let bill = await freight(1000, [r.id]); assert.deepEqual(await diff(() => voidBill(ME, bill.id, 'mistake')), { stock: -1000, payable: 1000 }); assert.equal(await costOf(u), 100)
    await change(u, 'remove', 6); bill = await freight(1000, [r.id]); await change(u, 'remove', 2); await deliver([u, 10, 100])
    const cost = (await costOf(u))!; assert.deepEqual(await diff(() => voidBill(ME, bill.id, 'mistake')), { stock: (100 - cost) * 12, cogs: -1000 - (100 - cost) * 12, payable: 1000 }); assert.equal(await costOf(u), 100)
    await assert.rejects(voidBill(ME, bill.id, 'again'), key('bills.err.voided')); assert.deepEqual(await landedOn([r.id]), [])
  }))
  it('entered and voided before the books ran, or months late, the books still agree', inA(async () => {
    const u = await make('L10'), r = await deliver([u, 4, 100]); assert.deepEqual(await diff(async () => { const b = await freight(400, [r.id]); await voidBill(ME, b.id, 'mistake') }), {})
    const b = await freight(400, [r.id], 'VALUE', { issuedOn: '2026-11-05' }); await syncBooks()
    const days = await sql(`SELECT DISTINCT e.date::text AS d FROM "JournalEntry" e WHERE e."documentKey" = 'bill:${b.id}' OR e."documentKey" IN (SELECT 'cost:' || c.id FROM "ProductCostChange" c WHERE c.reference = '${b.number}')`); assert.deepEqual(days.map(x => String((x as { d: string }).d).slice(0, 10)), ['2026-11-05'], 'both in the bill’s month')
  }))
  it('refuses what can’t be', inA(async () => {
    const u = await make('L11'), r = await deliver([u, 2, 0]), no = (b: object, k: string) => assert.rejects(createBill(ME, b as Record<string, unknown>), key(k), k), before = await db.supplierBill.count()
    await no(input(100, []), 'landed.err.none'); await no(input(100, ['nope']), 'landed.err.gone'); await no(input(100, [r.id, 'nope']), 'landed.err.gone'); await no(input(100, [r.id]), 'landed.err.free'); await no(input(100, [r.id], 'WEIGHT'), 'error.invalid'); await no(input(100, Array.from({ length: 51 }, (_, i) => `x${i}`)), 'landed.err.tooMany')
    assert.equal(await db.supplierBill.count(), before, 'nothing half saved')
    const b = await freight(100, [r.id], 'QUANTITY'); assert.equal(await costOf(u), 50, 'free goods cost what bringing them cost')
    const [line] = await db.supplierBillLine.findMany({ where: { billId: b.id } }); await assert.rejects(returnGoods(ME, b.id, { clientRef: ref(), reason: 'wrong', lines: [{ id: line.id, quantity: 1 }] }), key('landed.err.return'))
  }))
  it('sent twice makes one; several at once, with stock moving, all count', inA(async () => {
    const u = await make('L12'), v = await make('L13'), r = await deliver([u, 100, 100], [v, 100, 100]), same = input(10_000, [r.id]); const both = await Promise.all([1, 2, 3].map(() => createBill(ME, same))); assert.equal(both.filter(b => !b.again).length, 1); assert.equal(await costOf(u), 150)
    await Promise.all([...[1, 2, 3, 4].map(() => freight(2000, [r.id])), change(u, 'add', 1), change(v, 'remove', 1), deliver([v, 1, 100], [u, 1, 100])]); assert.equal((await landedOn([r.id])).length, 5)
  }))
  it('the database itself keeps a split whole and final', inA(async () => {
    const u = await make('L14'), r = await deliver([u, 2, 100]), b = await freight(100, [r.id])
    await assert.rejects(sql(`UPDATE "LandedCost" SET amount = 1 WHERE "billId" = '${b.id}'`), /never changes/); await assert.rejects(sql(`DELETE FROM "LandedCost" WHERE "billId" = '${b.id}'`), /never changes/); await assert.rejects(sql(`UPDATE "SupplierBill" SET "landedBy" = 'QUANTITY' WHERE id = '${b.id}'`), /cannot change/)
    await assert.rejects(sql(`INSERT INTO "SupplierBill" (id, number, "supplierId", currency, total, "issuedOn", "dueOn", "landedBy") VALUES ('zz', 'ZZ', 'port', 'USD', 100, '2026-12-01', '2026-12-01', 'VALUE')`), /make up the whole/)
  }))
  it('never reaches another company’s deliveries', async () => {
    const id = await runAsCompany(world.a, async () => (await deliver([await make('L15'), 1, 100])).id)
    await runAsCompany(world.b, async () => { await assert.rejects(createBill(ME, input(100, [id])), key('landed.err.gone')); assert.deepEqual(await deliveryChoices(id), []); assert.deepEqual(await landedOn([id]), []); assert.equal((await stockValue({ q: '', at: '', noCost: false }, 1, 1)).totals.value, 0); })
  })
})
