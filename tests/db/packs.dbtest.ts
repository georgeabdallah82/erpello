import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { createBill, returnGoods, returnable, voidBill } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, duplicateProduct, updateProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { suggestion } from '@/lib/reorder'
import { stockValue } from '@/lib/stock-value'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', BOX = { name: 'Box', size: 12 }
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods' } }) })
const sql = (q: string) => admin(q, world.a.databaseUrl), key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, async () => { await work(); const b = await books(); assert.equal(b.stock, (await stockValue({ q: '', at: '', noCost: false }, 1, 1)).totals.value, 'the books and the stock agree'); assert.equal(0 - b.payable, (await db.supplierBill.aggregate({ _sum: { total: true }, where: { voidedAt: null } }))._sum.total! - ((await db.supplierPayment.aggregate({ _sum: { amount: true }, where: { voidedAt: null } }))._sum.amount ?? 0), 'the books and what is owed agree') })
const input = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, status: 'ACTIVE', packs: [BOX, { name: 'Carton', size: 48 }], ...more })
const make = async (sku: string, more: object = {}) => ({ productId: (await createProduct(input(sku, more))).id, variantId: null })
const draft = (lines: object[], more: object = {}) => saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 11, lines, ...more })
const placed = async (lines: object[]) => { const o = await draft(lines); return placeOrder(o.id, o.updatedAt.toISOString()) }
const item = (id: string) => db.purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: id } })
const receive = async (id: string, quantity: number) => { const o = await db.purchaseOrder.findUniqueOrThrow({ where: { id } }); return receiveOrder(ME, id, { seen: o.updatedAt.toISOString(), lines: [{ id: (await item(id)).id, quantity }] }) }
const cost = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).costPrice

describe('buying in packs', () => {
  it('a product keeps its packs; a copy has them too; another change leaves them', inA(async () => {
    const { productId: id } = await make('K1'), packs = async (of: string) => (await db.productPack.findMany({ where: { productId: of }, orderBy: { size: 'asc' } })).map(p => [p.name, p.size]), p = await db.product.findUniqueOrThrow({ where: { id } })
    assert.deepEqual(await packs(id), [['Box', 12], ['Carton', 48]]); assert.deepEqual(await packs((await duplicateProduct(id, n => `${n} 2`)).id), [['Box', 12], ['Carton', 48]])
    const { changed } = await updateProduct(id, input('K1', { packs: [{ name: 'Box', size: 24 }] }), p.updatedAt.toISOString()); assert.deepEqual(changed, ['packs']); assert.deepEqual(await packs(id), [['Box', 24]])
  }))
  it('three boxes at $10: 36 pieces, a bill of exactly $30, and nothing lost when they come in parts', inA(async () => {
    const u = await make('K2'), o = await placed([{ ...u, quantity: 3, unitCost: 1000, pack: BOX }]); assert.equal(o.totalCost, 3000); const i = await item(o.id); assert.deepEqual([i.quantityOrdered, i.unitCost, i.totalCost, i.packName, i.packSize], [36, 83, 3000, 'Box', 12])
    const worth: number[] = []; for (const n of [12, 5, 19]) worth.push((await receive(o.id, n)).receipt.goodsTotal); assert.deepEqual([worth[0], worth.reduce((a, b) => a + b)], [1000, 3000])
    assert.equal((await db.inventoryItem.findFirstOrThrow({ where: u })).quantity, 36); assert.equal(await cost(u.productId), 83); assert.equal((await db.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status, 'RECEIVED')
    const bills = await db.supplierBill.findMany({ where: { purchaseOrderId: o.id }, include: { lines: true } }); assert.equal(bills.reduce((n, b) => n + b.total - b.vatAmount, 0), 3000); assert.ok(bills.every(b => b.lines[0].packName === 'Box' && b.lines[0].total === b.total - b.vatAmount))
  }))
  it('a box and single pieces go back at their part of the bill, to the last cent', inA(async () => {
    const u = await make('K3'), o = await placed([{ ...u, quantity: 1, unitCost: 1000, pack: BOX }]), { bill } = await receive(o.id, 12), line = (await returnable(bill!.id))!.lines[0], back = async (quantity: number) => { const { goods } = await returnGoods(ME, bill!.id, { clientRef: crypto.randomUUID(), reason: 'broken', lines: [{ id: line.id, quantity }] }); return goods.total - goods.vatAmount }
    const parts = [await back(1), await back(1), await back(10)]; assert.equal(parts[0], 83); assert.equal(parts.reduce((a, b) => a + b), 1000); const all = await db.supplierReturn.findMany({ where: { billId: bill!.id } }); assert.equal(all.reduce((n, r) => n + r.total, 0), bill!.total)
    await assert.rejects(back(1), key('bills.err.left'))
  }))
  it('the average cost uses what was really paid, next to goods bought by the piece; freight still splits by value', inA(async () => {
    const u = await make('K4', { costPrice: 100 }); await receive((await placed([{ ...u, quantity: 12, unitCost: 100 }])).id, 12); const { receipt } = await receive((await placed([{ ...u, quantity: 1, unitCost: 1000, pack: BOX }])).id, 12); assert.equal(await cost(u.productId), Math.round((1200 + 1000) / 24))
    const freight = async () => (await createBill(ME, { clientRef: crypto.randomUUID(), supplierId: 'sup', lines: [{ description: 'Freight', quantity: 1, unitCost: 240 }], landed: { by: 'VALUE', receipts: [receipt.id] } })).bill, b = await freight(); assert.equal(await cost(u.productId), 92 + 10); await voidBill(ME, b.id, 'mistake'); assert.equal(await cost(u.productId), 92)
  }))
  it('next time, the page suggests the pack it was last bought in, at that price', inA(async () => {
    const u = await make('K5'); assert.deepEqual(await suggestion(u), { unitCost: null, packs: [BOX, { name: 'Carton', size: 48 }], pack: null }); await receive((await placed([{ ...u, quantity: 2, unitCost: 1000, pack: BOX }])).id, 7)
    assert.deepEqual((await suggestion(u)).pack, { ...BOX, cost: 1000 }); await receive((await placed([{ ...u, quantity: 2, unitCost: 90 }])).id, 2); const s = await suggestion(u); assert.deepEqual([s.pack, s.unitCost], [null, 90])
  }))
  it('refuses a pack the product doesn’t have, but a draft keeps the one it had', inA(async () => {
    const u = await make('K6'), line = { ...u, quantity: 1, unitCost: 1000, pack: BOX }; await assert.rejects(draft([{ ...line, pack: { name: 'Box', size: 10 } }]), key('packs.err.gone')); await assert.rejects(draft([{ ...line, pack: { name: 'Crate', size: 12 } }]), key('packs.err.gone'))
    const o = await draft([line]), p = await db.product.findUniqueOrThrow({ where: { id: u.productId } }); await updateProduct(u.productId, input('K6', { packs: [] }), p.updatedAt.toISOString())
    const again = await saveOrder(ME, o.id, { supplierId: 'sup', locationId: 'shop', lines: [{ ...line, quantity: 2 }], seen: o.updatedAt.toISOString() }); assert.equal(again.totalCost, 2000); await assert.rejects(draft([line]), key('packs.err.gone'))
  }))
  it('the database keeps packs whole and worth what was agreed', inA(async () => {
    const u = await make('K7'), o = await placed([{ ...u, quantity: 2, unitCost: 1000, pack: BOX }]), i = await item(o.id), { receipt, bill } = await receive(o.id, 12)
    for (const set of [`"packSize" = 6`, `"packName" = 'Crate'`]) await assert.rejects(sql(`UPDATE "PurchaseOrderItem" SET ${set} WHERE id = '${i.id}'`), /cannot change/)
    await assert.rejects(sql(`INSERT INTO "PurchaseReceiptLine" (id, "receiptId", "orderItemId", "productId", quantity, "unitCost", total) VALUES ('w', '${receipt.id}', '${i.id}', '${u.productId}', 6, 83, 498)`), /worth what the order says/)
    const d = await draft([{ ...u, quantity: 1, unitCost: 1000, pack: BOX }]), j = await item(d.id); for (const set of [`"quantityOrdered" = 13`, `"totalCost" = 1100`, `"packName" = NULL`]) await assert.rejects(sql(`UPDATE "PurchaseOrderItem" SET ${set} WHERE id = '${j.id}'`), /counts/)
    const { goods } = await returnGoods(ME, bill!.id, { clientRef: crypto.randomUUID(), reason: 'broken', lines: [{ id: (await returnable(bill!.id))!.lines[0].id, quantity: 1 }] }), [l] = await db.supplierReturnLine.findMany({ where: { returnId: goods.id } })
    await assert.rejects(sql(`INSERT INTO "SupplierReturnLine" (id, "returnId", "billLineId", description, quantity, "unitCost", total) VALUES ('w', '${goods.id}', '${l.billLineId}', 'x', 1, 83, 90)`), /worth what the bill says/)
    for (const [t, p, w] of [[1000, 1, 12], [5, 1, 2], [1_000_000_000, 9_999_999, 10_000_000], [0, 3, 7]]) { const { share } = await import('@/lib/packs'); assert.equal((await sql(`SELECT share_of(${t}, ${p}, ${w}) AS n`) as { n: number }[])[0].n, share(t, p, w)) }
  }))
  it('company B sees none of A’s packs and can’t order in them', async () => {
    const u = await runAsCompany(world.a, () => make('K8')); await runAsCompany(world.b, async () => { assert.deepEqual(await suggestion(u), { unitCost: null, packs: [], pack: null }); await assert.rejects(draft([{ ...u, quantity: 1, unitCost: 1, pack: BOX }]), UserError); assert.equal(await db.productPack.count(), 0) })
  })
})
