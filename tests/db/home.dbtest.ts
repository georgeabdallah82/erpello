import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { homeFigures } from '@/lib/home'
import { createBill } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { placeOrder, saveOrder } from '@/lib/purchase-orders'
import { adjustStock } from '@/lib/stock'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', person = (...permissions: string[]) => ({ role: 'STAFF', permissions }) as unknown as Parameters<typeof homeFigures>[0]
const boss = person('stockValue.view', 'inventory.view', 'payables.view', 'purchaseOrders.view')
const past = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
const world = twoCompanies(async () => {
  await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } })
  await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods' } })
})

describe('The home page', () => {
  it('shows what the company has, owes and waits for', () => runAsCompany(world.a, async () => {
    const make = async (sku: string) => (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE' }))).id
    const full = await make('FULL')
    await make('EMPTY')
    await adjustStock(ME, { unit: { productId: full, variantId: null }, locationId: 'shop', kind: 'add', quantity: 30, reason: 'found', seen: undefined })
    const order = await saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', expectedOn: past(3), lines: [{ productId: full, variantId: null, quantity: 5, unitCost: 400 }] })
    assert.equal((await homeFigures(boss)).orders!.open, 0, 'a draft is not on its way')
    await placeOrder(order.id, order.updatedAt.toISOString())
    await createBill(ME, { clientRef: crypto.randomUUID(), supplierId: 'sup', reference: 'T-1', issuedOn: past(20), dueOn: past(10), vatAmount: 0, lines: [{ description: 'Transport', quantity: 1, unitCost: 5000 }] })
    const f = await homeFigures(boss)
    assert.equal(f.value!.value, 12_000); assert.equal(f.value!.pieces, 30)
    assert.equal(f.levels!.out, 1); assert.equal(f.levels!.ok, 1)
    assert.deepEqual(f.owed, { total: 5000, late: 5000, lateSuppliers: 1 }); assert.deepEqual(f.orders, { open: 1, late: 1 })
  }))
  it('shows a person only the figures of pages they may open', () => runAsCompany(world.a, async () => {
    assert.deepEqual(await homeFigures(person()), { value: null, levels: null, expiring: null, owed: null, orders: null, owing: null, sold: null, toDeliver: null, low: null, flow: [] })
    const keeper = await homeFigures(person('inventory.view'))
    assert.ok(keeper.levels); assert.equal(keeper.value, null, 'what the stock costs has its own permission'); assert.equal(keeper.owed, null); assert.ok(keeper.low); assert.deepEqual(keeper.flow, []); assert.deepEqual((await homeFigures(person('orders.view'))).flow.map(f => f.step), ['QUOTE', 'ORDER'])
  }))
  it('never counts another company', () => runAsCompany(world.b, async () => {
    const f = await homeFigures(boss)
    assert.equal(f.value!.value, 0); assert.equal(f.levels!.out, 0); assert.equal(f.owed!.total, 0); assert.equal(f.orders!.open, 0); assert.deepEqual(f.low, []); assert.deepEqual((await homeFigures(person('orders.view', 'receivables.view'))).flow.map(x => [x.step, x.count, x.sum]), [['QUOTE', 0, 0], ['ORDER', 0, 0], ['open', 0, 0], ['overdue', 0, 0]])
  }))
})
