import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it } from 'node:test'
import { admin, emptyDatabase, twoCompanies } from './setup'
import { balances, leftOut, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { runAsCompany } from '@/lib/company/current'
import { messagesFor, translator } from '@/lib/i18n'
import { billPage, returnGoods } from '@/lib/payables-server'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, updateProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { adjustStock, type Unit } from '@/lib/stock'
import { countItem, postTake, startTake } from '@/lib/stock-takes'
import { ON_THE_WAY, costChanges, exportStockValue, stockValue, valueByPlace } from '@/lib/stock-value'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { UserError } from '@/lib/user-error'
import { readXlsx } from '@/lib/xlsx'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone', ALL = { q: '', at: '', noCost: false }
const world = twoCompanies(async () => {
  for (const [id, name, isDefault] of [['shop', 'Shop', true], ['store', 'Warehouse', false]] as const) await db.storeLocation.create({ data: { id, name, handle: id, isDefault } })
  await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods' } })
})
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const sql = (q: string) => admin(q, world.a.databaseUrl)
const stockInBooks = async () => { await syncBooks(); const a = (await balances()).find(x => x.systemKey === 'stock')!; return a.debit - a.credit }
// After every test: the books' stock is what is in stock times what it costs, to the cent.
const agree = async () => assert.equal(await stockInBooks(), (await stockValue(ALL, 1, 1)).totals.value, 'the books and the stock agree')
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, async () => { await work(); await agree() })
const product = (sku: string, more: object = {}) => readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more })
const make = async (sku: string, costPrice: number | null = 400): Promise<Unit> => ({ productId: (await createProduct(product(sku, { costPrice }))).id, variantId: null })
const change = (unit: Unit, kind: string, quantity: number, locationId = 'shop') => adjustStock(ME, { unit, locationId, kind, quantity, reason: 'test change', seen: undefined })
const seen = (o: { updatedAt: Date }) => o.updatedAt.toISOString()
async function order(lines: [Unit, number, number][], locationId = 'shop') {
  const o = await saveOrder(ME, null, { supplierId: 'sup', locationId, lines: lines.map(([u, quantity, unitCost]) => ({ ...u, quantity, unitCost })) }), placed = await placeOrder(o.id, seen(o)), items = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: o.id } })
  return { id: o.id, seen: seen(placed), lines: lines.map(([u, quantity]) => ({ id: items.find(i => i.productId === u.productId && i.variantId === u.variantId)!.id, quantity })) }
}
const receive = async (o: Awaited<ReturnType<typeof order>>) => receiveOrder(ME, o.id, { seen: o.seen, lines: o.lines })
const deliver = async (...lines: [Unit, number, number][]) => receive(await order(lines))
const costOf = async (u: Unit) => { const p = await db.product.findUniqueOrThrow({ where: { id: u.productId }, include: { variants: true } }); return p.variants.find(v => v.id === u.variantId)?.costPrice ?? p.costPrice }
const history = async (u: Unit) => (await db.productCostChange.findMany({ where: { productId: u.productId }, orderBy: { createdAt: 'asc' } })).map(c => [c.source, c.oldCost, c.newCost, Number(c.valueChange), Number(c.openingValue)])
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const now = await books(); return Object.fromEntries(Object.keys(now).map(k => [k, now[k] - before[k]] as const).filter(([, n]) => n)) }

describe('a delivery', () => {
  it('moves the cost to the average, and what leaves after it leaves at the average', inA(async () => {
    const u = await make('A1', 1000); await change(u, 'add', 10)
    assert.deepEqual(await diff(() => deliver([u, 10, 2000])), { stock: 20_000, payable: -20_000 }); assert.equal(await costOf(u), 1500)
    assert.deepEqual(await diff(() => change(u, 'damage', 2)), { stock: -3000, stock_adjustments: 3000 })
    await deliver([u, 2, 1500]); assert.equal(await costOf(u), 1500); assert.deepEqual(await history(u), [['edit', null, 1000, 0, 0], ['receipt', 1000, 1500, 0, 0]], 'the same cost again adds no line')
  }))
  it('posts what rounding to a cent leaves over', inA(async () => {
    const u = await make('A2', null); await deliver([u, 2, 100]); assert.equal(await costOf(u), 100)
    assert.deepEqual(await diff(() => deliver([u, 1, 101])), { stock: 100 * 3 - 200, payable: -101, stock_adjustments: 1 }); assert.deepEqual((await history(u)).at(-1), ['receipt', 100, 100, -1, 0])
  }))
  it('gives a cost to what had none; free goods bring the average down', inA(async () => {
    const u = await make('A3', null); await deliver([u, 4, 250]); assert.equal(await costOf(u), 250); await deliver([u, 4, 0]); assert.equal(await costOf(u), 125)
    const free = await make('A4', null); await deliver([free, 3, 0]); assert.equal(await costOf(free), 0)
  }))
  it('keeps each size its own cost; a size without one follows the product', inA(async () => {
    const { id } = await createProduct(product('A5', { variants: ['S', 'M'].map(x => ({ name: x, sku: `A5-${x}`, options: { Size: x } })) })), [s, m] = (await db.productVariant.findMany({ where: { productId: id }, orderBy: { name: 'desc' } })).map(v => ({ productId: id, variantId: v.id }))
    await change(s, 'add', 10); await change(m, 'add', 5); await deliver([s, 10, 600]); assert.deepEqual([await costOf(s), await costOf(m)], [500, 400])
    // Only the size that follows it moves with the product.
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 450 WHERE id = '${id}'`)), { stock: 250, stock_adjustments: -250 }); assert.deepEqual([await costOf(s), await costOf(m)], [500, 450])
    assert.deepEqual(await diff(() => sql(`UPDATE "ProductVariant" SET "costPrice" = NULL WHERE id = '${s.variantId}'`)), { stock: -1000, stock_adjustments: 1000 })
  }))
  it('counts every location and what is on its way', inA(async () => {
    const u = await make('A6', 100); await change(u, 'add', 10); const t = await saveTransfer(null, { fromId: 'shop', toId: 'store', lines: [{ ...u, quantity: 6 }] }), sent = await sendTransfer(ME, t.id, seen(t))
    const way = await stockValue({ ...ALL, q: 'A6', at: ON_THE_WAY }, 1, 9); assert.deepEqual([way.totals.pieces, way.totals.value], [6, 600]); assert.ok((await valueByPlace()).some(p => p.id === null && p.pieces === 6)); await agree()
    await deliver([u, 10, 300]); assert.equal(await costOf(u), 200); const [line] = await db.inventoryTransferItem.findMany({ where: { transferId: t.id } }); await agree()
    assert.deepEqual(await diff(() => receiveTransfer(ME, t.id, { [line.id]: 5 }, seen(sent))), { stock: -200, stock_adjustments: 200 })
    const back = await saveTransfer(null, { fromId: 'store', toId: 'shop', lines: [{ ...u, quantity: 5 }] }), gone = await sendTransfer(ME, back.id, seen(back)); assert.deepEqual(await diff(() => cancelTransfer(ME, back.id, seen(gone))), {})
  }))
  it('several at once each find the average the last one left', inA(async () => {
    const u = await make('A7', 100), v = await make('A8', 100); await change(u, 'add', 10); await change(v, 'add', 10)
    // In opposite orders, with other stock moving meanwhile: none waits for another for good.
    const orders = []; for (let i = 0; i < 6; i++) orders.push(await order(i % 2 ? [[u, 10, 300], [v, 10, 300]] : [[v, 10, 300], [u, 10, 300]]))
    await Promise.all([...orders.map(receive), ...[1, 2, 3].map(() => change(u, 'add', 1)), sql(`UPDATE "Product" SET "costPrice" = "costPrice" + 10 WHERE sku = 'A8'`)])
    const rows = await db.productCostChange.findMany({ where: { productId: u.productId, source: 'receipt' }, orderBy: { createdAt: 'asc' } }); assert.equal(rows.length, 6); assert.ok((await costOf(u))! > 250)
  }))
  it('a product page open since before can’t put the old cost back', inA(async () => {
    const u = await make('A9', 100), before = await db.product.findUniqueOrThrow({ where: { id: u.productId } }); await change(u, 'add', 1); await deliver([u, 1, 300])
    await assert.rejects(updateProduct(u.productId, product('A9', { costPrice: 100 }), seen(before)), (e: unknown) => e instanceof UserError && e.status === 409); assert.equal(await costOf(u), 200)
  }))
})
describe('a cost changed by hand', () => {
  it('makes the stock worth more or less, from the page or straight in the database', inA(async () => {
    const u = await make('H1', 100); await change(u, 'add', 10); const p = await db.product.findUniqueOrThrow({ where: { id: u.productId } })
    assert.deepEqual(await diff(() => updateProduct(u.productId, product('H1', { costPrice: 130 }), seen(p))), { stock: 300, stock_adjustments: -300 }); assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 90 WHERE sku = 'H1'`)), { stock: -400, stock_adjustments: 400 })
    const [c] = await db.productCostChange.findMany({ where: { productId: u.productId, newCost: 90 } }); assert.equal((await recordLinks([`cost:${c.id}`])).get(`cost:${c.id}`), `/admin/stock-value?view=changes&product=${u.productId}`)
  }))
  it('opening stock that gets its cost later is the owner’s; what was found since is a gain', inA(async () => {
    const u = await make('H2', null), take = await startTake(ME, { locationId: (await db.storeLocation.create({ data: { id: 'new', name: 'New branch', handle: 'new' } })).id, opening: true, note: '' }); await countItem(ME, take.id, u, 10); await postTake(ME, take.id); await change(u, 'add', 2, 'new')
    assert.deepEqual((await leftOut()).noCost.items.map(x => x.name), ['Item H2']); const { totals, rows } = await stockValue({ ...ALL, noCost: true }, 1, 9); assert.deepEqual([totals.noCost, totals.value, rows[0].cost, rows[0].quantity], [1, 0, null, 12])
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 50 WHERE sku = 'H2'`)), { stock: 600, equity: -500, stock_adjustments: -100 }); assert.equal((await leftOut()).noCost.total, 0)
    // Cleared and filled in again: it was the owner's once.
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = NULL WHERE sku = 'H2'; UPDATE "Product" SET "costPrice" = 60 WHERE sku = 'H2'`)), { stock: 120, stock_adjustments: -120 })
  }))
  it('is refused below zero, and its history never changes', inA(async () => {
    const u = await make('H3'); await assert.rejects(sql(`UPDATE "Product" SET "costPrice" = -1 WHERE id = '${u.productId}'`), /violates check/)
    const { id } = await createProduct(product('H4', { variants: [{ name: 'S', sku: 'H4-S', options: { Size: 'S' }, costPrice: 700 }] })), [v] = await db.productVariant.findMany({ where: { productId: id } }); assert.equal(v.costPrice, 700); await assert.rejects(sql(`UPDATE "ProductVariant" SET "costPrice" = -1 WHERE id = '${v.id}'`), /violates check/)
    for (const q of [`UPDATE "ProductCostChange" SET "valueChange" = 5`, `DELETE FROM "ProductCostChange"`]) await assert.rejects(sql(q), /never|cannot|can't/i, q)
  }))
})
describe('goods sent back', () => {
  it('leave at the average; the difference to what the supplier charged is a gain or a loss', inA(async () => {
    const u = await make('R1', 100); await change(u, 'add', 10); const { bill } = await deliver([u, 10, 300]); assert.equal(await costOf(u), 200)
    const { lines } = (await billPage(bill!.id))!; assert.deepEqual(await diff(() => returnGoods(ME, bill!.id, { clientRef: crypto.randomUUID(), reason: 'broken', lines: [{ id: lines[0].id, quantity: 4 }] })), { payable: 1200, stock: -800, stock_adjustments: -400 })
  }))
})
describe('the page and its file', () => {
  it('finds items, adds up, and exports the same numbers', inA(async () => {
    const u = await make('P1', 250), none = await make('P2', null); await change(u, 'add', 4); await change(none, 'add', 3); const all = await stockValue(ALL, 1, 500), sum = (k: 'value' | 'retail' | 'quantity') => all.rows.reduce((n, r) => n + r[k], 0)
    assert.deepEqual([sum('quantity'), sum('value'), sum('retail'), all.rows.length], [all.totals.pieces, all.totals.value, all.totals.retail, all.totals.items]); assert.equal(all.rows[0].cost, null, 'what needs a cost comes first'); assert.equal((await valueByPlace()).reduce((n, p) => n + p.value, 0), all.totals.value)
    const { rows } = await stockValue({ ...ALL, q: 'item p1' }, 5, 10); assert.deepEqual(rows.map(r => [r.sku, r.quantity, r.cost, r.value, r.retail]), [['P1', 4, 250, 1000, 4000]]); assert.equal((await stockValue({ ...ALL, at: 'nowhere' }, 1, 10)).totals.items, 0)
    const { file, count } = await exportStockValue({ ...ALL, q: 'item p' }, translator(messagesFor('en'))), sheet = await readXlsx(file as Uint8Array<ArrayBuffer>); assert.equal(count, 2); assert.deepEqual(sheet.slice(1).map(r => [r.cells[0], r.cells[3], r.cells[4], r.cells[5]]), [['P2', '3', '', ''], ['P1', '4', '2.5', '10']])
    const changes = await costChanges({ q: 'P1', productId: '' }, 1, 10); assert.deepEqual(changes.rows.map(c => [c.name, c.newCost, c.source]), [['Item P1', 250, 'edit']])
  }))
})
describe('two companies', () => {
  it('neither sees the other’s stock, costs or file', async () => {
    const a = await runAsCompany(world.a, async () => (await db.productCostChange.findFirstOrThrow()))
    await runAsCompany(world.b, async () => {
      assert.equal((await stockValue(ALL, 1, 10)).totals.items, 0); assert.deepEqual(await valueByPlace(), []); assert.equal((await costChanges({ q: '', productId: a.productId }, 1, 10)).total, 0); assert.equal((await exportStockValue(ALL, translator(messagesFor('en')))).count, 0); assert.equal((await recordLinks([`cost:${a.id}`])).size, 0)
      await change(await make('B', 70), 'add', 2); await agree(); assert.equal((await stockValue(ALL, 1, 10)).totals.value, 140)
    })
  })
})
describe('a company that already had stock', () => {
  it('keeps its costs, gets the missing ones from its deliveries, and its books then agree', async () => {
    const url = await emptyDatabase('costs'), dir = 'prisma/migrations', all = readdirSync(dir).filter(d => /^\d/.test(d)).sort(), at = all.indexOf('20270102090000_average_cost'), run = async (names: string[]) => { for (const n of names) await admin(readFileSync(`${dir}/${n}/migration.sql`, 'utf8'), url) }
    await run(all.slice(0, at))
    const item = (id: string, cost: number | null, n: number, moves: [string, number, number | null, string?][]) => `INSERT INTO "Product" (id, name, slug, sku, "basePrice", "costPrice", "updatedAt") VALUES ('${id}', '${id}', '${id}', '${id}', 1, ${cost}, now()); INSERT INTO "InventoryItem" (id, "productId", "locationId", quantity) VALUES ('${id}', '${id}', 'l', ${n});`
      + moves.map(([type, q, c, reference], i) => `INSERT INTO "InventoryMovement" (id, "inventoryId", type, quantity, "unitCost", "referenceId") VALUES ('${id}${i}', '${id}', '${type}', ${q}, ${c}, ${reference ? `'${reference}'` : null});`).join('')
    await admin(`INSERT INTO "StoreLocation" (id, name, handle, "updatedAt") VALUES ('l', 'L', 'l', now());${item('same', 100, 5, [['ADJUSTMENT', 5, 100]])}${item('moved', 150, 7, [['ADJUSTMENT', 5, 100], ['RECEIPT', 2, 300]])}${item('arrived', null, 12, [['ADJUSTMENT', 9, null, 'opening:t'], ['RECEIPT', 2, 100], ['RECEIPT', 1, 400]])}${item('unknown', null, 3, [['ADJUSTMENT', 3, null, 'opening:t']])}${item('late', 50, 6, [['ADJUSTMENT', 4, null, 'opening:t'], ['ADJUSTMENT', 2, null]])}`, url)
    const line = (n: string, account: string, d: number, c: number) => `INSERT INTO "JournalLine" (id, "entryId", "accountId", debit, credit) VALUES ('${n}', 'e', (SELECT id FROM "LedgerAccount" WHERE "systemKey" = '${account}'), ${d}, ${c});`
    await admin(`BEGIN; INSERT INTO "JournalEntry" (id, number, date, memo, source, "documentKey", currency) VALUES ('e', 'JE-000001', '2026-12-01', '', 'stock_change', 'latecost:late1', 'USD');${line('1', 'stock', 80, 0)}${line('2', 'stock_adjustments', 0, 80)}COMMIT`, url)
    await run(all.slice(at))
    assert.deepEqual((await admin(`SELECT "productId", "oldCost", "newCost", "valueChange"::int AS v, "openingValue"::int AS o FROM "ProductCostChange" WHERE source = 'start' ORDER BY 1`, url)).map(r => Object.values(r)), [['arrived', null, 200, 12 * 200 - 600, 1800], ['late', 50, 50, 300 - 80, 200], ['moved', 150, 150, 1050 - 1100, 0]])
    assert.deepEqual((await admin(`SELECT id, "costPrice" FROM "Product" ORDER BY 1`, url)).map(r => r.costPrice), [200, 50, 150, 100, null])
  })
})
