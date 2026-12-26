import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances, entries, leftOut, recordLinks } from '@/lib/accounting-server'
import { dayIn, lastRun, syncBooks } from '@/lib/accounting-sync'
import { companyToday } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { forEachCompany } from '@/lib/company/jobs'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { placeOrder, receiveOrder, saveOrder } from '@/lib/purchase-orders'
import { adjustStock, type Unit } from '@/lib/stock'
import { countItem, postTake, startTake } from '@/lib/stock-takes'
import { receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => {
  for (const [id, name, isDefault] of [['shop', 'Shop', true], ['store', 'Warehouse', false]] as const) await db.storeLocation.create({ data: { id, name, handle: id, isDefault } })
  await db.supplier.create({ data: { id: 'sup', name: 'Bekaa Foods', vatBps: 1100 } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const sql = (q: string) => admin(q, world.a.databaseUrl)
const make = async (sku: string, costPrice: number | null = 400): Promise<Unit> => ({ productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice, status: 'ACTIVE' }))).id, variantId: null })
const change = (unit: Unit, kind: string, quantity: number, reason = 'test change', locationId = 'shop') => adjustStock(ME, { unit, locationId, kind, quantity, reason, seen: undefined })
const seen = (o: { updatedAt: Date }) => o.updatedAt.toISOString()
// Each account's balance (debit +, credit -).
const books = async () => Object.fromEntries((await balances()).filter(a => a.debit !== a.credit).map(a => [a.systemKey!, a.debit - a.credit]))
const of = async (documentKey: string) => (await db.journalEntry.findMany({ where: { documentKey }, include: { lines: { include: { account: true } } }, orderBy: { number: 'asc' } })).map(e => ({ ...e, net: Object.fromEntries(e.lines.map(l => [l.account.systemKey, l.debit - l.credit])) }))
const diff = async (work: () => Promise<unknown>) => { await syncBooks(); const before = await books(); await work(); await syncBooks(); const after = await books(); return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].map(k => [k, (after[k] ?? 0) - (before[k] ?? 0)] as const).filter(([, n]) => n)) }

describe('the posting run', () => {
  it('posts an opening count as the owner’s, a stock take as one entry, and a repeated run posts nothing', inA(async () => {
    const x = await make('B1', 250), y = await make('B2', 100), opening = await startTake(ME, { locationId: 'shop', opening: true, note: '' })
    await countItem(ME, opening.id, x, 10); await countItem(ME, opening.id, y, 5); await postTake(ME, opening.id)
    assert.deepEqual(await syncBooks(ME), { ranAt: (await lastRun())!.ranAt, entries: 1 }); assert.deepEqual(await books(), { stock: 3000, equity: -3000 })
    const take = await startTake(ME, { locationId: 'shop', note: '' }); await countItem(ME, take.id, x, 8); await countItem(ME, take.id, y, 9); await postTake(ME, take.id)
    assert.equal((await syncBooks()).entries, 1); assert.equal((await syncBooks()).entries, 0); assert.equal((await lastRun())!.entries, 0)
    const [entry, more] = await of(`stocktake:${take.id}`); assert.equal(more, undefined); assert.deepEqual(entry.net, { stock: -100, stock_adjustments: 100 }); assert.equal(entry.memo, take.number); assert.equal(entry.source, 'stock_take'); assert.match(entry.number, /^JE-\d{6}$/)
    // The books agree with the shelf.
    const [{ value }] = await sql(`SELECT sum(i.quantity * p."costPrice")::int AS value FROM "InventoryItem" i JOIN "Product" p ON p.id = i."productId"`); assert.equal((await books()).stock, value)
  }))
  it('posts stock found, damaged and missing from a transfer; what only moved between locations posts nothing', inA(async () => {
    const x = await make('B3', 200)
    assert.deepEqual(await diff(() => change(x, 'add', 10, 'found behind the door')), { stock: 2000, stock_adjustments: -2000 }); assert.deepEqual(await diff(() => change(x, 'damage', 1)), { stock: -200, stock_adjustments: 200 })
    const t = await saveTransfer(null, { fromId: 'shop', toId: 'store', lines: [{ ...x, quantity: 6 }] }); let sent!: Awaited<ReturnType<typeof sendTransfer>>
    assert.deepEqual(await diff(async () => { sent = await sendTransfer(ME, t.id, seen(t)) }), {})
    const [line] = await db.inventoryTransferItem.findMany({ where: { transferId: t.id } }); assert.deepEqual(await diff(() => receiveTransfer(ME, t.id, { [line.id]: 4 }, seen(sent))), { stock: -400, stock_adjustments: 400 })
    const [entry] = await of(`transfer:${t.id}`); assert.equal(entry.source, 'transfer_missing'); assert.equal(entry.memo, t.reference)
    const move = await db.inventoryMovement.findFirstOrThrow({ where: { reason: 'found behind the door' } }), found = await of(`invmove:${move.id}`); assert.equal(found[0].memo, 'Item B3 \u00b7 found behind the door')
    const links = await recordLinks([`invmove:${move.id}`, `transfer:${t.id}`, 'purchase:nothing']); assert.deepEqual([...links.values()].sort(), [`/admin/stock/${x.productId}`, `/admin/transfers/${t.id}`])
  }))
  it('posts a delivery as stock, VAT to reclaim and owed to the supplier, on the day it came', inA(async () => {
    const x = await make('B4'), o = await saveOrder(ME, null, { supplierId: 'sup', locationId: 'shop', vatPercent: 11, lines: [{ ...x, quantity: 10, unitCost: 333 }] }), placed = await placeOrder(o.id, seen(o)), [item] = await db.purchaseOrderItem.findMany({ where: { purchaseOrderId: o.id } })
    assert.deepEqual(await diff(() => receiveOrder(ME, o.id, { lines: [{ id: item.id, quantity: 7 }], receivedOn: '2026-02-03', seen: seen(placed) })), { stock: 2331, vat_input: 256, payable: -2587 })
    const receipt = await db.purchaseReceipt.findFirstOrThrow({ where: { purchaseOrderId: o.id } }), [entry] = await of(`purchase:${receipt.id}`); assert.equal(entry.date.toISOString().slice(0, 10), '2026-02-03'); assert.equal(entry.memo, `${receipt.number} \u00b7 Bekaa Foods`)
    assert.equal((await recordLinks([`purchase:${receipt.id}`])).get(`purchase:${receipt.id}`), `/admin/purchase-orders/${o.id}`)
  }))
  it('says what has no cost, posts it when the cost is filled in, and follows the cost from then on', inA(async () => {
    const x = await make('B5', null); assert.deepEqual(await diff(() => change(x, 'add', 4)), {}); let out = await leftOut(); assert.deepEqual(out.noCost.items.map(p => p.name), ['Item B5']); assert.equal(out.noCost.total, 1)
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 150 WHERE id = '${x.productId}'`)), { stock: 600, stock_adjustments: -600 })
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 900 WHERE id = '${x.productId}'`)), { stock: 3000, stock_adjustments: -3000 }); out = await leftOut(); assert.equal(out.noCost.total, 0)
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = NULL WHERE id = '${x.productId}'`)), { stock: -3600, stock_adjustments: 3600 }); assert.equal((await leftOut()).noCost.total, 1)
    assert.deepEqual(await diff(() => sql(`UPDATE "Product" SET "costPrice" = 900 WHERE id = '${x.productId}'`)), { stock: 3600, stock_adjustments: -3600 })
    // Free is a cost: nothing to post, and nothing to ask about.
    const free = await make('B6', 0); assert.deepEqual(await diff(() => change(free, 'add', 4)), {}); assert.equal((await leftOut()).noCost.total, 0)
  }))
  it('an amount too large for an entry is left out and said, and doesn’t stop the rest', inA(async () => {
    const huge = await make('B7', 100_000_000), x = await make('B8', 100)
    assert.deepEqual(await diff(async () => { await change(huge, 'add', 22); await change(x, 'add', 1) }), { stock: 100, stock_adjustments: -100 }); assert.equal((await leftOut()).tooLarge, 1)
    assert.deepEqual(await diff(() => change(huge, 'add', 21)), { stock: 2_100_000_000, stock_adjustments: -2_100_000_000 }); await db.journalEntry.findFirstOrThrow({ where: { lines: { some: { debit: 2_100_000_000 } } } })
    assert.deepEqual(await diff(() => change(huge, 'remove', 21)), { stock: -2_100_000_000, stock_adjustments: 2_100_000_000 })
  }))
  it('several runs at once post everything once, with no number used twice', inA(async () => {
    const x = await make('B9', 10); await syncBooks(); const start = await db.journalEntry.count()
    for (let i = 0; i < 12; i++) await change(x, 'add', 1, `piece ${i} found`)
    const runs = await Promise.all([1, 2, 3, 4].map(() => syncBooks())); assert.equal(runs.reduce((n, r) => n + r.entries, 0), 12); assert.equal(await db.journalEntry.count() - start, 12)
    const [{ n, last }] = await sql(`SELECT count(*)::int AS n, max(substr(number, 4)::int) AS last FROM "JournalEntry"`); assert.equal(n, last, 'numbers without a gap')
  }))
  it('more than one batch is posted in one run', inA(async () => {
    const x = await make('BIG', 5); await change(x, 'add', 1); await syncBooks(); const { id } = await db.inventoryItem.findFirstOrThrow({ where: { productId: x.productId } })
    await sql(`INSERT INTO "InventoryMovement" (id, "inventoryId", type, quantity, "unitCost", reason) SELECT 'bulk' || n, '${id}', 'ADJUSTMENT', 1, 5, 'many' FROM generate_series(1, 450) n`)
    assert.equal((await syncBooks()).entries, 450); assert.equal((await syncBooks()).entries, 0)
  }))
  it('a closed month stays as it was: the entry is dated today and says where it belongs', inA(async () => {
    const x = await make('B10', 100); await change(x, 'add', 3, 'late one'); const move = await db.inventoryMovement.findFirstOrThrow({ where: { reason: 'late one' } })
    // Movements never change, so this one is put in the past by going around the rule, as only a test can.
    await sql(`ALTER TABLE "InventoryMovement" DISABLE TRIGGER "InventoryMovement_final"; UPDATE "InventoryMovement" SET "createdAt" = '2026-03-31 22:30:00' WHERE id = '${move.id}'; ALTER TABLE "InventoryMovement" ENABLE TRIGGER "InventoryMovement_final"; INSERT INTO "AccountingPeriodClose" (month) VALUES ('2026-04')`)
    await syncBooks(); const [entry] = await of(`invmove:${move.id}`); assert.equal(entry.date.toISOString().slice(0, 10), await companyToday()); assert.equal(entry.lateFrom!.toISOString().slice(0, 10), '2026-04-01', 'already April in Beirut'); assert.equal(dayIn(move.createdAt, 'Asia/Beirut'), await companyToday())
    await assert.rejects(sql(`INSERT INTO "JournalEntry" (id, number, date, memo, source, "documentKey", currency) VALUES ('x', 'X', '2026-04-05', '', 'stock_change', 'x', 'USD')`), /closed/)
  }))
})
describe('the database', () => {
  it('refuses an entry that doesn’t balance or has no lines, and any change to one', inA(async () => {
    const [cash, sales] = ['cash', 'sales'].map(k => `(SELECT id FROM "LedgerAccount" WHERE "systemKey" = '${k}')`), entry = `INSERT INTO "JournalEntry" (id, number, date, memo, source, "documentKey", currency) VALUES ('bad', 'BAD', '2026-05-05', '', 'stock_change', 'bad', 'USD')`, line = (id: string, account: string, d: number, c: number) => `; INSERT INTO "JournalLine" (id, "entryId", "accountId", debit, credit) VALUES ('${id}', 'bad', ${account}, ${d}, ${c})`
    await assert.rejects(sql(entry), /no lines/); await assert.rejects(sql(entry + line('l1', cash, 5, 0)), /balance|no lines/); await assert.rejects(sql(entry + line('l1', cash, 5, 0) + line('l2', sales, 0, 4)), /balance/)
    assert.equal(await db.journalEntry.count({ where: { id: 'bad' } }), 0)
    for (const q of [`UPDATE "JournalEntry" SET memo = 'x'`, `DELETE FROM "JournalEntry"`, `UPDATE "JournalLine" SET debit = 1 WHERE debit > 0`, `DELETE FROM "JournalLine"`]) await assert.rejects(sql(q), /never changed or deleted/, q)
  }))
})
describe('two companies', () => {
  it('neither sees nor posts the other’s; the night job keeps each one’s own, and one failing doesn’t stop the other', async () => {
    await runAsCompany(world.b, async () => { assert.deepEqual(await books(), {}); assert.equal((await entries({}, 1, 50)).total, 0); await change(await make('J1', 700), 'add', 2) })
    const a = await runAsCompany(world.a, async () => { await syncBooks(); return { books: await books(), n: await db.journalEntry.count(), id: (await db.journalEntry.findFirstOrThrow()).documentKey } })
    assert.deepEqual((await forEachCompany(() => syncBooks())).map(r => r.ok), [true, true])
    await runAsCompany(world.b, async () => { assert.deepEqual(await books(), { stock: 1400, stock_adjustments: -1400 }); const cash = (await balances()).find(x => x.systemKey === 'stock')!; assert.equal((await entries({ account: cash.id }, 9, 50)).rows.length, 1); if (a.id.startsWith('invmove:') || a.id.startsWith('purchase:')) assert.equal((await recordLinks([a.id])).size, 0) })
    await runAsCompany(world.a, async () => { assert.deepEqual(await books(), a.books); assert.equal(await db.journalEntry.count(), a.n) })
    const broken = { ...world.a, id: 'co_broken', databaseUrl: world.a.databaseUrl.replace(/\/[^/]+$/, '/no_such_database') }, results = await forEachCompany(() => syncBooks(), { companies: [broken, world.b] })
    assert.deepEqual(results.map(r => [r.company, r.ok]).sort(), [[broken.id, false], [world.b.id, true]].sort())
  })
  it('entries are found by account and by day', inA(async () => {
    const all = await entries({}, 1, 50), vat = (await balances()).find(a => a.systemKey === 'vat_input')!
    assert.ok(all.total > 450 && all.rows.length === 50 && all.pages > 9); assert.equal((await entries({ account: vat.id }, 1, 50)).total, 1)
    const day = new Date('2026-02-03T00:00:00Z'); assert.equal((await entries({ from: day, to: day }, 1, 50)).total, 1); assert.equal((await entries({ from: new Date('2099-01-01') }, 1, 50)).total, 0)
  }))
})
