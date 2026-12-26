import { arriveBatches, batchesOn, returnBatches, tookFrom, type Taken } from '@/lib/batches'
import type { Measure } from '@/lib/measures'
import { db } from '@/lib/prisma'
import { TIMES, lockShelves, moveStock, nextNumber, openLocation, readItem, readQuantity, shelves, unitKey, type Tx, type Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Moving stock from one location to another. A draft changes nothing; sending takes the stock off the first shelf;
// receiving puts what arrived on the second. What was sent and didn't arrive is lost stock, and the books follow it.
// `seen` is when the transfer was last saved as the person's page showed it.
export const MAX_LINES = 500
export type Line = Unit & { quantity: number; measure: Measure }
export const transferRef = (id: string) => `transfer:${id}`

export function readLines(raw: unknown): Line[] {
  if (!Array.isArray(raw)) throw userError('error.invalid')
  if (raw.length > MAX_LINES) throw userError('transfers.err.tooMany', 400, undefined, { max: MAX_LINES })
  const lines = raw.map(x => { const item = readItem(x); return { ...item, quantity: readQuantity((x as { quantity?: unknown })?.quantity, 1, item.measure) } })
  if (new Set(lines.map(unitKey)).size !== lines.length) throw userError('transfers.err.twice')
  return lines
}
async function held(tx: Tx, id: string, seen: unknown, status?: 'DRAFT' | 'IN_TRANSIT') {
  await tx.$queryRaw`SELECT 1 AS ok FROM "InventoryTransfer" WHERE "id" = ${id} FOR UPDATE`
  const transfer = await tx.inventoryTransfer.findUnique({ where: { id }, include: { items: true } })
  if (!transfer) throw userError('transfers.err.gone', 404)
  if (transfer.updatedAt.toISOString() !== seen || (status && transfer.status !== status)) throw userError('transfers.err.changed', 409)
  return transfer
}

export async function saveTransfer(id: string | null, input: { fromId?: unknown; toId?: unknown; notes?: unknown; lines?: unknown; seen?: unknown }) {
  const lines = readLines(input.lines), notes = String(input.notes ?? '').trim().slice(0, 500) || null
  if (!lines.length) throw userError('transfers.err.empty')
  if (input.fromId && input.fromId === input.toId) throw userError('transfers.err.same')
  return db.$transaction(async tx => {
    if (id) await held(tx, id, input.seen, 'DRAFT')
    const from = await openLocation(tx, input.fromId), to = await openLocation(tx, input.toId)
    // Also says so now, not on sending day, when an item can't have stock.
    await shelves(tx, from.id, lines)
    const data = { fromLocationId: from.id, toLocationId: to.id, notes }
    if (id) await tx.inventoryTransferItem.deleteMany({ where: { transferId: id } })
    const transfer = id ? await tx.inventoryTransfer.update({ where: { id }, data }) : await tx.inventoryTransfer.create({ data: { ...data, reference: await nextNumber(tx, 'transfer', 'TR') } })
    await tx.inventoryTransferItem.createMany({ data: lines.map(({ measure: _m, ...l }) => ({ ...l, transferId: transfer.id })) })
    return transfer
  }, TIMES)
}

export const sendTransfer = (actorId: string, id: string, seen: unknown) => db.$transaction(async tx => {
  const transfer = await held(tx, id, seen, 'DRAFT')
  const from = await openLocation(tx, transfer.fromLocationId); await openLocation(tx, transfer.toLocationId)
  const shelf = await shelves(tx, from.id, transfer.items)
  await lockShelves(tx, [...shelf.values()])
  const before = await batchesOn(tx, [...shelf.values()])
  await moveStock(tx, { type: 'TRANSFER', reason: null, referenceId: transferRef(id), actorId, costed: false }, transfer.items.map(i => ({ inventoryId: shelf.get(unitKey(i))!, delta: -i.quantity })))
  const taken = tookFrom(before, await batchesOn(tx, [...shelf.values()])), lots = transfer.items.flatMap(i => { const batches = taken.get(shelf.get(unitKey(i))!); return batches ? [{ id: i.id, batches }] : [] })
  if (lots.length) await tx.$executeRaw`UPDATE "InventoryTransferItem" i SET "batches" = w.batches FROM jsonb_to_recordset(${JSON.stringify(lots)}::jsonb) AS w(id text, batches jsonb) WHERE i."id" = w.id`
  return tx.inventoryTransfer.update({ where: { id }, data: { status: 'IN_TRANSIT', shippedAt: new Date() } })
}, TIMES)

// `received`: how many arrived, by line; a line that isn't named arrived whole. Never more than was sent: extra pieces are found
// stock, which is counted, not received.
export const receiveTransfer = (actorId: string, id: string, received: unknown, seen: unknown) => db.$transaction(async tx => {
  const transfer = await held(tx, id, seen, 'IN_TRANSIT'), given = (received ?? {}) as Record<string, unknown>
  const items = transfer.items.map(i => ({ ...i, received: Object.hasOwn(given, i.id) ? readQuantity(given[i.id], 0, 'KG') : i.quantity }))
  if (items.some(i => i.received > i.quantity)) throw userError('transfers.err.more')
  const to = await openLocation(tx, transfer.toLocationId), shelf = await shelves(tx, to.id, items)
  // First, so that nothing is counted both here and on its way.
  await tx.$executeRaw`UPDATE "InventoryTransferItem" i SET "received" = w.received FROM jsonb_to_recordset(${JSON.stringify(items.map(i => ({ id: i.id, received: i.received })))}::jsonb) AS w(id text, received int) WHERE i."id" = w.id`
  const done = await tx.inventoryTransfer.update({ where: { id }, data: { status: 'RECEIVED', receivedAt: new Date() } })
  const move = { reason: null, referenceId: transferRef(id), actorId }
  await moveStock(tx, { ...move, type: 'TRANSFER', costed: false }, items.map(i => ({ inventoryId: shelf.get(unitKey(i))!, delta: i.quantity })))
  await moveStock(tx, { ...move, type: 'ADJUSTMENT', costed: true }, items.map(i => ({ inventoryId: shelf.get(unitKey(i))!, delta: i.received - i.quantity })))
  await arriveBatches(tx, actorId, to.id, items.map(i => ({ ...i, inventoryId: shelf.get(unitKey(i))!, batches: i.batches as Taken[] | null })))
  return { transfer: done, missing: items.reduce((n, i) => n + i.quantity - i.received, 0) }
}, TIMES)

// A draft is only put away; one on its way goes back to the shelf it came from.
export const cancelTransfer = (actorId: string, id: string, seen: unknown) => db.$transaction(async tx => {
  const transfer = await held(tx, id, seen)
  if (transfer.status !== 'DRAFT' && transfer.status !== 'IN_TRANSIT') throw userError('transfers.err.changed', 409)
  if (transfer.status === 'IN_TRANSIT') {
    const from = await openLocation(tx, transfer.fromLocationId), shelf = await shelves(tx, from.id, transfer.items)
    await moveStock(tx, { type: 'TRANSFER', reason: null, referenceId: transferRef(id), actorId, costed: false }, transfer.items.map(i => ({ inventoryId: shelf.get(unitKey(i))!, delta: i.quantity })))
    await returnBatches(tx, actorId, from.id, transfer.items.map(i => ({ ...i, inventoryId: shelf.get(unitKey(i))!, batches: i.batches as Taken[] | null })))
  }
  return { transfer: await tx.inventoryTransfer.update({ where: { id }, data: { status: 'CANCELLED' } }), returned: transfer.status === 'IN_TRANSIT' }
}, TIMES)
