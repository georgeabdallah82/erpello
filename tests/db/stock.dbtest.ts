import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { runAsCompany } from '@/lib/company/current'
import { LOCATION_HISTORY, LOCATION_LINKED, createLocation, deleteLocation, readLocation, updateLocation } from '@/lib/locations'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct, deleteProducts } from '@/lib/products'
import { adjustStock, moveStock, setLowLevel, type Unit } from '@/lib/stock'
import { findItems, stockLevels } from '@/lib/stock-list'
import { cancelTake, countItem, countSheet, importCounts, postTake, removeCount, startTake, takeLines, takeTotals } from '@/lib/stock-takes'
import { readTable } from '@/lib/table-file'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { translator, messagesFor } from '@/lib/i18n'
import { UserError } from '@/lib/user-error'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
// The same ids in both companies, so a mix-up would show.
const world = twoCompanies(async () => {
  for (const [id, name, isDefault] of [['shop', 'Shop', true], ['store', 'Warehouse', false]] as const) await db.storeLocation.create({ data: { id, name, handle: id, isDefault } })
})
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const make = async (sku: string, more: object = {}): Promise<Unit> => ({ productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1000, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null })
const adjust = (unit: Unit, kind: string, quantity: unknown, seen = 0, locationId = 'shop') => adjustStock(ME, { unit, locationId, kind, quantity, reason: 'for the test', seen })
const row = (u: Unit, locationId = 'shop') => db.inventoryItem.findFirst({ where: { ...u, locationId } })
const onHand = async (u: Unit, at = 'shop') => (await row(u, at))?.quantity ?? 0
const moves = async (u: Unit) => (await db.inventoryMovement.findMany({ where: { inventory: u }, orderBy: { createdAt: 'asc' } })).map(m => [m.type, m.quantity, m.unitCost])
// The history always adds up to the shelf (nothing here is sold, so nothing is reserved by a movement).
const adds = async () => assert.deepEqual(await db.$queryRaw`SELECT i."id" FROM "InventoryItem" i LEFT JOIN "InventoryMovement" m ON m."inventoryId" = i."id" GROUP BY i."id" HAVING i."quantity" <> COALESCE(sum(m."quantity"), 0)`, [])

describe('changing stock by hand', () => {
  it('counts, adds, takes off and writes off, each kept with its cost, never below what is reserved', inA(async () => {
    const u = await make('HAND')
    await adjust(u, 'count', 10); await adjust(u, 'add', 5); await adjust(u, 'remove', 2); await adjust(u, 'damage', 1); await adjust(u, 'count', 9, 12)
    assert.equal(await onHand(u), 9)
    assert.deepEqual(await moves(u), [['ADJUSTMENT', 10, 400], ['ADJUSTMENT', 5, 400], ['ADJUSTMENT', -2, 400], ['DAMAGE', -1, 400], ['ADJUSTMENT', -3, 400]])
    await db.inventoryItem.update({ where: { id: (await row(u))!.id }, data: { reserved: 6 } })
    await assert.rejects(adjust(u, 'remove', 4), key('stock.err.short')); await adjust(u, 'remove', 3); assert.equal(await onHand(u), 6)
    await assert.rejects(adjust(u, 'count', 8, 9), key('stock.err.moved'), 'the page showed an older number')
    await assert.rejects(adjust(u, 'count', 6, 6), key('stock.err.same'))
    for (const bad of [0, -1, 1.5, '', null, 1e9, 'x']) await assert.rejects(adjust(u, 'add', bad), key('stock.err.quantity'), String(bad))
    await assert.rejects(adjustStock(ME, { unit: u, locationId: 'shop', kind: 'add', quantity: 1, reason: ' ', seen: 0 }), key('stock.err.reason'))
    await assert.rejects(adjust(u, 'add', 1, 0, 'nowhere'), key('locations.err.choose'))
    await adds()
  }))
  it('keeps stock of the sizes, not of the product, and not of what isn\'t counted', inA(async () => {
    const sized = await make('SIZED', { variants: [{ sku: 'SIZED-S', options: { Size: 'S' } }] }), loose = await make('LOOSE', { trackInventory: false })
    const s = await db.productVariant.findUniqueOrThrow({ where: { sku: 'SIZED-S' } })
    for (const u of [sized, loose]) await assert.rejects(adjust(u, 'add', 1), key('stock.err.notCounted'))
    await assert.rejects(adjust({ productId: loose.productId, variantId: s.id }, 'add', 1), key('stock.err.notCounted'), 'another product\'s size')
    await assert.rejects(adjust({ productId: 'none', variantId: null }, 'add', 1), key('stock.err.item'))
    await adjust({ ...sized, variantId: s.id }, 'add', 4); assert.equal(await onHand({ ...sized, variantId: s.id }), 4)
  }))
  it('many people at the same moment: every change counts once, and it never goes below zero', inA(async () => {
    const u = await make('BUSY')
    await Promise.all(Array.from({ length: 10 }, () => adjust(u, 'add', 1)))
    assert.deepEqual([await db.inventoryItem.count({ where: u }), await onHand(u)], [1, 10], 'one row, also when ten made the first one together')
    const taken = await Promise.allSettled(Array.from({ length: 8 }, () => adjust(u, 'remove', 3)))
    assert.deepEqual([taken.filter(r => r.status === 'fulfilled').length, await onHand(u)], [3, 1])
    assert.ok(taken.every(r => r.status === 'fulfilled' || key('stock.err.short')(r.reason))); await adds()
  }))
  it('the database itself refuses a second row, less than is reserved, and a rewritten history', inA(async () => {
    const u = await make('RULES'); await adjust(u, 'add', 2)
    const { id } = (await row(u))!, sql = (q: string) => admin(q, world.a.databaseUrl)
    await assert.rejects(sql(`INSERT INTO "InventoryItem" (id, "productId", "locationId") VALUES ('twice', '${u.productId}', 'shop')`), /unique/)
    await assert.rejects(sql(`UPDATE "InventoryItem" SET reserved = 3 WHERE id = '${id}'`), /reserved_on_shelf/)
    await assert.rejects(sql(`UPDATE "InventoryMovement" SET quantity = 9 WHERE "inventoryId" = '${id}'`), /never changed/)
    await assert.rejects(sql(`DELETE FROM "Product" WHERE id = '${u.productId}'`), /never changed/)
    await assert.rejects(sql(`DELETE FROM "StoreLocation" WHERE id = 'shop'`), /foreign key/)
    await assert.rejects(db.$transaction(tx => moveStock(tx, { type: 'TRANSFER', reason: null, referenceId: null, actorId: ME, costed: false }, [{ inventoryId: id, delta: 1 }, { inventoryId: id, delta: 1 }])), /twice/)
  }))
})

describe('locations', () => {
  const place = (name: string, more = {}) => readLocation({ name, ...more })
  it('there is always one usual location', inA(async () => {
    const usual = async () => (await db.storeLocation.findMany({ where: { isDefault: true } })).map(l => l.name)
    const van = await createLocation(place('Van')); assert.deepEqual(await usual(), ['Shop'])
    await updateLocation(van.id, place('Van', { isDefault: true })); assert.deepEqual(await usual(), ['Van'])
    await updateLocation(van.id, place('Van')); assert.deepEqual(await usual(), ['Van'], 'only choosing another one changes it')
    await assert.rejects(updateLocation(van.id, place('Van', { active: false })), key('locations.err.offUsual')); await assert.rejects(deleteLocation(van.id), key('locations.err.offUsual'))
    await assert.rejects(createLocation(place('SHOP')), key('locations.err.taken'))
    await Promise.all(['shop', 'store'].map((id, i) => updateLocation(id, place(['Shop', 'Warehouse'][i], { isDefault: true })))); assert.equal((await usual()).length, 1)
    await updateLocation('shop', place('Shop', { isDefault: true })); assert.deepEqual(await deleteLocation(van.id), { name: 'Van' })
  }))
  it('one with stock or unfinished work can\'t be turned off; one with a history can\'t be deleted', inA(async () => {
    const u = await make('PLACE'), { id } = await createLocation(place('Kiosk')), off = () => updateLocation(id, place('Kiosk', { active: false }))
    await adjust(u, 'add', 1, 0, id); await assert.rejects(off(), key('locations.err.offStock')); await adjust(u, 'remove', 1, 0, id)
    const take = await startTake(ME, { locationId: id }); await assert.rejects(off(), key('locations.err.offBusy')); await cancelTake(take.id)
    await off(); await assert.rejects(adjust(u, 'add', 1, 0, id), key('locations.err.off')); await assert.rejects(deleteLocation(id), key('locations.err.used'))
  }))
  it('every table that names a location is known here', inA(async () => {
    const rows = await db.$queryRaw<{ t: string }[]>`SELECT DISTINCT table_name::text AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name ILIKE '%locationId'`
    assert.deepEqual(rows.map(r => r.t).sort(), [...LOCATION_HISTORY, ...LOCATION_LINKED].sort())
  }))
})

describe('transfers', () => {
  const draft = (lines: object[], more = {}) => saveTransfer(null, { fromId: 'shop', toId: 'store', lines, ...more }), seen = (t: { updatedAt: Date }) => t.updatedAt.toISOString()
  it('takes stock off one shelf when sent and puts it on the other when received; what is missing is lost at cost', inA(async () => {
    const u = await make('MOVE'); await adjust(u, 'add', 10)
    const t = await draft([{ ...u, quantity: 4 }]); assert.match(t.reference, /^TR-\d{5}$/); assert.equal(await onHand(u), 10, 'a draft moves nothing')
    const saved = await saveTransfer(t.id, { fromId: 'shop', toId: 'store', lines: [{ ...u, quantity: 6 }], seen: seen(t) })
    await assert.rejects(sendTransfer(ME, t.id, seen(t)), key('transfers.err.changed'), 'the older page may not send it')
    const sent = await sendTransfer(ME, t.id, seen(saved)); assert.deepEqual([await onHand(u), await onHand(u, 'store')], [4, 0])
    const [{ id: line }] = await db.inventoryTransferItem.findMany({ where: { transferId: t.id } })
    await assert.rejects(receiveTransfer(ME, t.id, { [line]: 7 }, seen(sent)), key('transfers.err.more')); await assert.rejects(receiveTransfer(ME, t.id, { [line]: null }, seen(sent)), key('stock.err.count'))
    const { missing } = await receiveTransfer(ME, t.id, { [line]: 5 }, seen(sent)); assert.equal(missing, 1)
    assert.deepEqual([await onHand(u), await onHand(u, 'store')], [4, 5])
    assert.deepEqual((await moves(u)).slice(1), [['TRANSFER', -6, null], ['TRANSFER', 6, null], ['ADJUSTMENT', -1, 400]]); await adds()
    await assert.rejects(admin(`UPDATE "InventoryTransfer" SET notes = 'x' WHERE id = '${t.id}'`, world.a.databaseUrl), /cannot change/)
    await assert.rejects(admin(`UPDATE "InventoryTransferItem" SET quantity = 9 WHERE "transferId" = '${t.id}'`, world.a.databaseUrl), /cannot change/)
    await assert.rejects(admin(`DELETE FROM "InventoryTransfer" WHERE id = '${t.id}'`, world.a.databaseUrl), /never deleted/)
  }))
  it('is sent once, whoever presses first, and all of it or nothing', inA(async () => {
    const [u, w] = [await make('ONCE'), await make('SHORT')]; await adjust(u, 'add', 10); await adjust(w, 'add', 1)
    const t = await draft([{ ...u, quantity: 3 }]), both = await Promise.allSettled([1, 2, 3].map(() => sendTransfer(ME, t.id, seen(t))))
    assert.deepEqual([both.filter(r => r.status === 'fulfilled').length, await onHand(u)], [1, 7])
    const now = await db.inventoryTransfer.findUniqueOrThrow({ where: { id: t.id } }), got = await Promise.allSettled([1, 2, 3].map(() => receiveTransfer(ME, t.id, {}, seen(now))))
    assert.deepEqual([got.filter(r => r.status === 'fulfilled').length, await onHand(u, 'store')], [1, 3])
    const short = await draft([{ ...u, quantity: 2 }, { ...w, quantity: 2 }]); await assert.rejects(sendTransfer(ME, short.id, seen(short)), key('stock.err.short')); assert.deepEqual([await onHand(u), await onHand(w)], [7, 1]); await adds()
  }))
  it('on its way it can be sent back, and its places can\'t be turned off', inA(async () => {
    const u = await make('BACK'); await adjust(u, 'add', 5)
    const t = await draft([{ ...u, quantity: 5 }]), sent = await sendTransfer(ME, t.id, seen(t)); assert.equal(await onHand(u), 0)
    await assert.rejects(updateLocation('store', readLocation({ name: 'Warehouse', active: false })), (e: unknown) => key('locations.err.offBusy')(e) || key('locations.err.offStock')(e))
    assert.equal((await cancelTransfer(ME, t.id, seen(sent))).returned, true); assert.equal(await onHand(u), 5)
    await assert.rejects(cancelTransfer(ME, t.id, seen(await db.inventoryTransfer.findUniqueOrThrow({ where: { id: t.id } }))), key('transfers.err.changed')); await adds()
  }))
  it('two transfers in opposite directions at the same moment both finish', inA(async () => {
    const units = await Promise.all(Array.from({ length: 6 }, (_, i) => make(`CROSS-${i}`)))
    for (const u of units) for (const at of ['shop', 'store']) await adjust(u, 'add', 50, 0, at)
    const work = await Promise.all(Array.from({ length: 8 }, (_, i) => saveTransfer(null, { fromId: i % 2 ? 'shop' : 'store', toId: i % 2 ? 'store' : 'shop', lines: (i % 3 ? units : [...units].reverse()).map(u => ({ ...u, quantity: 2 })) })))
    const sent = await Promise.all(work.map(t => sendTransfer(ME, t.id, seen(t)))); await Promise.all(sent.map(t => receiveTransfer(ME, t.id, {}, seen(t))))
    for (const u of units) assert.deepEqual([await onHand(u), await onHand(u, 'store')], [50, 50])
    await adds()
  }))
  it('refuses a list that makes no sense', inA(async () => {
    const u = await make('ODD'), line = { ...u, quantity: 1 }
    await assert.rejects(draft([]), key('transfers.err.empty')); await assert.rejects(draft([line, line]), key('transfers.err.twice')); await assert.rejects(draft([line], { toId: 'shop' }), key('transfers.err.same'))
    await assert.rejects(draft([{ ...u, quantity: 0 }]), key('stock.err.quantity')); await assert.rejects(draft([line], { toId: '' }), key('locations.err.choose')); await assert.rejects(draft([{ productId: 'none', quantity: 1 }]), key('stock.err.item'))
  }))
})

describe('stock takes', () => {
  it('posts only the difference found, so a sale while counting isn\'t missing stock', inA(async () => {
    const [u, w, same] = [await make('COUNT'), await make('NOCOST', { costPrice: null }), await make('SAME')]; await adjust(u, 'add', 20); await adjust(w, 'add', 3); await adjust(same, 'add', 2)
    const take = await startTake(ME, { locationId: 'shop' }); assert.match(take.number, /^ST-\d{5}$/)
    await assert.rejects(startTake(ME, { locationId: 'shop' }), key('takes.err.open')); await assert.rejects(postTake(ME, take.id), key('takes.err.empty'))
    await countItem(ME, take.id, u, 5); await countItem(ME, take.id, u, 18); await countItem(ME, take.id, w, 4); await countItem(ME, take.id, same, 2)
    await adjust(u, 'remove', 7) // sold after it was counted
    const { totals } = await postTake(ME, take.id)
    assert.deepEqual(totals, { lines: 3, changed: 2, up: 1, down: 2, gain: 0, loss: 800, noCost: 1 }); assert.deepEqual([await onHand(u), await onHand(w)], [11, 4])
    assert.deepEqual([(await moves(u)).at(-1), (await moves(same)).length], [['ADJUSTMENT', -2, 400], 1])
    await db.product.update({ where: { id: u.productId }, data: { costPrice: 999 } }); assert.equal((await takeTotals(db, take.id)).loss, 800, 'a posted take keeps the cost of its day')
    await assert.rejects(countItem(ME, take.id, u, 1), key('takes.err.closed')); await assert.rejects(postTake(ME, take.id), key('takes.err.closed'))
    await assert.rejects(admin(`UPDATE "StockTakeLine" SET counted = 1 WHERE "takeId" = '${take.id}'`, world.a.databaseUrl), /cannot change/)
    assert.deepEqual((await deleteProducts([same.productId])).kept.length, 1, 'what was counted stays'); await adds()
  }))
  it('is refused whole when an item would end below what is reserved, and posted once', inA(async () => {
    const [u, w] = [await make('HELD'), await make('FINE')]; await adjust(u, 'add', 5); await adjust(w, 'add', 5)
    const take = await startTake(ME, { locationId: 'shop' }); await countItem(ME, take.id, u, 1); await countItem(ME, take.id, w, 1)
    const { id } = (await row(u))!; await db.inventoryItem.update({ where: { id }, data: { reserved: 3 } })
    await assert.rejects(postTake(ME, take.id), key('stock.err.short')); assert.equal(await onHand(w), 5)
    const [line] = (await takeLines(take.id, true, 1, 10)).filter(l => l.productId === u.productId); await removeCount(take.id, line.id)
    const posts = await Promise.allSettled([1, 2, 3].map(() => postTake(ME, take.id))); assert.deepEqual([posts.filter(r => r.status === 'fulfilled').length, await onHand(w), await onHand(u)], [1, 1, 5]); await adds()
  }))
  it('opening stock is only for a location where nothing moved yet, and is marked for the books', inA(async () => {
    await assert.rejects(startTake(ME, { locationId: 'shop', opening: true }), key('takes.err.opening'))
    const u = await make('OPENING'), { id } = await createLocation(readLocation({ name: 'New branch' })), take = await startTake(ME, { locationId: id, opening: true })
    await countItem(ME, take.id, u, 7); await postTake(ME, take.id)
    const [m] = await db.inventoryMovement.findMany({ where: { inventory: { locationId: id } } }); assert.deepEqual([m.quantity, m.unitCost, m.referenceId, m.actorId], [7, 400, `opening:${take.id}`, ME])
  }))
  it('goes out to a sheet, comes back filled in, and one wrong row saves nothing; 2,000 rows are quick', inA(async () => {
    await db.product.createMany({ data: Array.from({ length: 2000 }, (_, i) => ({ id: `bulk-${i}`, name: `Bulk ${i}`, sku: `BULK-${i}`, slug: `bulk-${i}`, barcode: `00${900000 + i}`, basePrice: 100, status: 'ACTIVE' as const })) })
    const { id: at } = await createLocation(readLocation({ name: 'Big store' })), take = await startTake(ME, { locationId: at })
    for (const locale of ['en', 'ar'] as const) {
      const table = await readTable(new Uint8Array(await new Response(await countSheet(take, translator(messagesFor(locale)))).arrayBuffer())); assert.ok(table.rows.length >= 2000)
      const from = table.headers.length - 1, bulk = table.rows.filter(r => r.cells[0].startsWith('BULK-')); assert.equal(bulk[0].cells[1].slice(0, 2), '00')
      for (const r of bulk) r.cells[from] = locale === 'en' ? '3' : '٤'
      const started = Date.now(); assert.deepEqual(await importCounts(ME, take.id, table), { saved: 2000, problems: [] }); assert.ok(Date.now() - started < 15_000)
    }
    assert.deepEqual(await takeTotals(db, take.id).then(x => [x.lines, x.up]), [2000, 8000]); await postTake(ME, take.id); assert.equal(await db.inventoryItem.count({ where: { locationId: at, quantity: 4 } }), 2000)
    const next = await startTake(ME, { locationId: at }), csv = (text: string) => readTable(new TextEncoder().encode(text))
    const bad = await importCounts(ME, next.id, await csv('Barcode,Counted\n00900001,5\n00900001,6\nNOPE,1\n00900002,two\n00900003,-1\n00900004,\n'))
    assert.deepEqual([bad.saved, bad.problems.map(p => [p.line, p.key])], [0, [[3, 'takes.err.twice'], [4, 'takes.err.code'], [5, 'takes.err.number'], [6, 'takes.err.number']]]); assert.equal((await takeTotals(db, next.id)).lines, 0)
    await assert.rejects(importCounts(ME, next.id, await csv('SKU,Price\nBULK-1,2')), key('takes.err.columns')); await adds()
  }))
})

describe('reading stock', () => {
  it('adds up the locations, says what is low or out, and finds a scanned code', inA(async () => {
    const u = await make('READ-1', { barcode: '5901234123457' }); await make('READ-12')
    await adjust(u, 'add', 30); await adjust(u, 'add', 2, 0, 'store')
    const list = async (locationId = '') => (await stockLevels({ q: 'read-1', locationId, page: 1, size: 50 })).rows.map(r => [r.sku, r.onHand, r.state])
    assert.deepEqual([await list(), await list('shop')], [[['READ-1', 32, 'low'], ['READ-12', 0, 'out']], [['READ-1', 30, 'ok'], ['READ-12', 0, 'out']]])
    await setLowLevel({ unit: u, locationId: 'store', level: 1 }); assert.deepEqual((await list())[0], ['READ-1', 32, 'ok'])
    assert.deepEqual([(await findItems('read-1', 'shop')).map(i => [i.sku, i.free]), (await findItems('5901234123457', 'store')).map(i => i.onHand), (await findItems('READ', 'shop')).length], [[['READ-1', 30]], [2], 2])
    await db.product.update({ where: { id: u.productId }, data: { status: 'ARCHIVED' } }); assert.equal((await list()).length, 2, 'archived, but still on the shelf')
  }))
})

describe('company B and the stock of company A', () => {
  it('cannot see, change, send, receive, count or post anything of A\'s', async () => {
    const a = await runAsCompany(world.a, async () => {
      const u = await make('SECRET'); await adjust(u, 'add', 9)
      const t = await saveTransfer(null, { fromId: 'shop', toId: 'store', lines: [{ ...u, quantity: 1 }] }), { id: place } = await createLocation(readLocation({ name: 'Only A' })), take = await startTake(ME, { locationId: place }); await countItem(ME, take.id, u, 3)
      return { u, t, take, place, seen: t.updatedAt.toISOString() }
    })
    await runAsCompany(world.b, async () => {
      assert.deepEqual([(await stockLevels({ q: '', locationId: '', page: 1, size: 50 })).total, (await findItems('SECRET', 'shop')).length, await db.inventoryMovement.count()], [0, 0, 0])
      await assert.rejects(adjust(a.u, 'add', 1), key('stock.err.item')); await assert.rejects(setLowLevel({ unit: a.u, locationId: 'shop', level: 1 }), key('stock.err.item'))
      await assert.rejects(saveTransfer(a.t.id, { fromId: 'shop', toId: 'store', lines: [{ ...a.u, quantity: 1 }], seen: a.seen }), key('transfers.err.gone'))
      await assert.rejects(sendTransfer(ME, a.t.id, a.seen), key('transfers.err.gone')); await assert.rejects(receiveTransfer(ME, a.t.id, {}, a.seen), key('transfers.err.gone')); await assert.rejects(cancelTransfer(ME, a.t.id, a.seen), key('transfers.err.gone'))
      await assert.rejects(countItem(ME, a.take.id, a.u, 1), key('takes.err.gone')); await assert.rejects(postTake(ME, a.take.id), key('takes.err.gone')); await assert.rejects(cancelTake(a.take.id), key('takes.err.gone')); await assert.rejects(removeCount(a.take.id, 'x'), key('takes.err.gone'))
      await assert.rejects(startTake(ME, { locationId: a.place }), key('locations.err.choose')); await assert.rejects(updateLocation(a.place, readLocation({ name: 'Mine' })), key('locations.err.gone')); await assert.rejects(deleteLocation(a.place), key('locations.err.gone'))
      assert.deepEqual(await takeLines(a.take.id, false, 1, 10), [])
    })
    await runAsCompany(world.a, async () => { assert.equal(await onHand(a.u), 9); assert.equal((await takeTotals(db, a.take.id)).lines, 1); assert.equal((await db.inventoryTransfer.findUniqueOrThrow({ where: { id: a.t.id } })).status, 'DRAFT') })
  })
})
