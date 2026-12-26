import { Prisma } from '@prisma/client'
import { getCompanyProfile } from '@/lib/company/profile'
import { COST } from '@/lib/costs'
import { inUnits, type Measure, type Sums } from '@/lib/measures'
import { db } from '@/lib/prisma'
import { TIMES, carries, lockShelves, moveStock, openLocation, readQuantity, shelves, sizeName, unitKey, type Tx, type Unit } from '@/lib/stock'
import { SUMS } from '@/lib/stock-value'
import { userError } from '@/lib/user-error'

// Batches: which lot stock came from, and when it expires. A batch only describes stock that is on the shelf already.
// When stock leaves, the database takes it first from what is in no batch, then from the batch that expires soonest
// (migration 20261228090000_batches). Every change here holds the shelf first, as a sale does.
export const batchRef = (id: string) => `batch:${id}`
export const day = (d: Date) => d.toISOString().slice(0, 10)
// The date it is now where the company is.
export const companyToday = async () => new Intl.DateTimeFormat('en-CA', { timeZone: (await getCompanyProfile()).timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
export function readLot(raw: unknown) { const lot = text(raw, 60); if (!lot) throw userError('batches.err.lot'); return lot }
export function readDay(raw: unknown): Date | null {
  if (raw == null || raw === '') return null
  const s = String(raw), d = /^20\d\d-\d\d-\d\d$/.test(s) ? new Date(`${s}T00:00:00Z`) : null
  if (!d || Number.isNaN(+d) || day(d) !== s) throw userError('batches.err.date')
  return d
}

export async function recordBatch(actorId: string, input: { unit: Unit & { measure?: Measure }; locationId: unknown; lot: unknown; expiresOn: unknown; receivedOn: unknown; quantity: unknown; note: unknown }) {
  const lot = readLot(input.lot), expiresOn = readDay(input.expiresOn), quantity = readQuantity(input.quantity, 1, input.unit.measure), today = new Date(`${await companyToday()}T00:00:00Z`), receivedOn = readDay(input.receivedOn) ?? today
  if (receivedOn > today) throw userError('batches.err.future')
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), inventoryId = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!
    const shelf = (await lockShelves(tx, [inventoryId])).get(inventoryId)!, free = shelf.quantity - await inBatches(tx, inventoryId)
    if (quantity > free) throw userError('batches.err.tooMany', 409, undefined, { name: sizeName(shelf.name, shelf.size), free: inUnits(free, shelf.measure) })
    return tx.stockBatch.create({ data: { productId: input.unit.productId, variantId: input.unit.variantId, inventoryId, locationId: location.id, lot, expiresOn, receivedOn, receivedQty: quantity, remaining: quantity, note: text(input.note, 200) || null, createdById: actorId } })
  }, TIMES)
}
const inBatches = async (tx: Tx, inventoryId: string, except?: string) => (await tx.stockBatch.aggregate({ where: { inventoryId, ...(except ? { id: { not: except } } : {}) }, _sum: { remaining: true } }))._sum.remaining ?? 0

// The batch as it is now, with its shelf held until this save ends.
async function held(tx: Tx, id: string) {
  const found = await tx.stockBatch.findUnique({ where: { id }, select: { inventoryId: true } })
  if (!found) throw userError('batches.err.gone', 404)
  const shelf = (await lockShelves(tx, [found.inventoryId])).get(found.inventoryId)!, batch = await tx.stockBatch.findUnique({ where: { id } })
  if (!batch) throw userError('batches.err.gone', 404)
  if (batch.closedAt) throw userError('batches.err.closed', 409, undefined, { lot: batch.lot })
  return { batch, shelf }
}
// `seen`: how many were left when the person opened it. If some were sold since, they look again.
export async function changeBatch(id: string, input: { lot: unknown; expiresOn: unknown; note: unknown; remaining: unknown; seen: unknown }) {
  const lot = readLot(input.lot), expiresOn = readDay(input.expiresOn), remaining = readQuantity(input.remaining, 0, 'KG')
  return db.$transaction(async tx => {
    const { batch, shelf } = await held(tx, id)
    if (batch.remaining !== input.seen) throw userError('batches.err.moved', 409, undefined, { quantity: inUnits(batch.remaining, shelf.measure) })
    const most = Math.min(batch.receivedQty, shelf.quantity - await inBatches(tx, batch.inventoryId, id))
    if (remaining > most) throw userError('batches.err.most', 409, undefined, { max: inUnits(most, shelf.measure) })
    return tx.stockBatch.update({ where: { id }, data: { lot, expiresOn, remaining, note: text(input.note, 200) || null } })
  }, TIMES)
}
// One recorded by mistake. The stock stays; it is only in no batch any more.
export const deleteBatch = (id: string) => db.$transaction(async tx => { await held(tx, id); return tx.stockBatch.delete({ where: { id } }) }, TIMES)

// Expired, damaged or called back: off the shelf, and a loss in the books at what it cost.
export async function writeOffBatch(actorId: string, id: string, input: { quantity: unknown; reason: unknown }) {
  const quantity = readQuantity(input.quantity, 1, 'KG'), reason = text(input.reason, 300)
  if (reason.length < 3) throw userError('stock.err.reason')
  return db.$transaction(async tx => {
    const { batch, shelf } = await held(tx, id), remaining = batch.remaining - quantity
    if (remaining < 0) throw userError('batches.err.most', 409, undefined, { max: inUnits(batch.remaining, shelf.measure) })
    // The batch first: then the shelf, now lower, leaves the other batches as they are.
    const now = await tx.stockBatch.update({ where: { id }, data: { remaining, writtenOff: batch.writtenOff + quantity, ...(remaining ? {} : { closedAt: new Date(), closedReason: reason }) } })
    await moveStock(tx, { type: 'DAMAGE', reason, referenceId: batchRef(id), actorId, costed: true }, [{ inventoryId: batch.inventoryId, delta: -quantity }])
    return now
  }, TIMES)
}

// ---- Transfers: the lot travels with the goods ----
export type Taken = { id: string; lot: string; expiresOn: string | null; receivedOn: string; quantity: number }
type OnShelf = Taken & { inventoryId: string }
export async function batchesOn(tx: Tx, inventoryIds: string[]): Promise<OnShelf[]> {
  const rows = await tx.stockBatch.findMany({ where: { inventoryId: { in: inventoryIds }, remaining: { gt: 0 } }, orderBy: [{ expiresOn: { sort: 'asc', nulls: 'last' } }, { receivedOn: 'asc' }, { id: 'asc' }] })
  return rows.map(b => ({ id: b.id, inventoryId: b.inventoryId, lot: b.lot, expiresOn: b.expiresOn && day(b.expiresOn), receivedOn: day(b.receivedOn), quantity: b.remaining }))
}
// What left each batch of a shelf between two looks at it, soonest-expiring first.
export function tookFrom(before: OnShelf[], after: OnShelf[]): Map<string, Taken[]> {
  const left = new Map(after.map(b => [b.id, b.quantity])), out = new Map<string, Taken[]>()
  for (const { inventoryId, ...b } of before) {
    const quantity = b.quantity - (left.get(b.id) ?? 0)
    if (quantity > 0) out.set(inventoryId, [...(out.get(inventoryId) ?? []), { ...b, quantity }])
  }
  return out
}
type Moved = Unit & { inventoryId: string; batches: Taken[] | null }
export const addBatches = (tx: Tx, actorId: string, locationId: string, rows: (Unit & { inventoryId: string; batch: Taken })[]) => tx.stockBatch.createMany({ data: rows.map(({ batch: b, ...r }) => ({
  inventoryId: r.inventoryId, productId: r.productId, variantId: r.variantId, locationId, lot: b.lot, expiresOn: readDay(b.expiresOn), receivedOn: readDay(b.receivedOn)!, receivedQty: b.quantity, remaining: b.quantity, createdById: actorId })) })
// If fewer arrived, the missing ones are taken to be of no batch, then of the one that expires last: a date to watch is
// never dropped by a guess.
export async function arriveBatches(tx: Tx, actorId: string, locationId: string, items: (Moved & { received: number })[]) {
  await addBatches(tx, actorId, locationId, items.flatMap(i => {
    let left = i.received
    return (i.batches ?? []).flatMap(b => { const quantity = Math.min(b.quantity, left); left -= quantity; return quantity ? [{ ...i, batch: { ...b, quantity } }] : [] })
  }))
}
// Sent back: into the batch it came from, or a new one if that was written off or deleted meanwhile.
export async function returnBatches(tx: Tx, actorId: string, locationId: string, items: Moved[]) {
  const rows = items.flatMap(i => (i.batches ?? []).map(batch => ({ ...i, batch })))
  if (!rows.length) return
  const back = await tx.$queryRaw<{ id: string }[]>`UPDATE "StockBatch" b SET "remaining" = b."remaining" + w.quantity FROM jsonb_to_recordset(${JSON.stringify(rows.map(r => r.batch))}::jsonb) AS w(id text, quantity int)
    WHERE b."id" = w.id AND b."closedAt" IS NULL AND b."remaining" + w.quantity <= b."receivedQty" RETURNING b."id"`, known = new Set(back.map(b => b.id))
  await addBatches(tx, actorId, locationId, rows.filter(r => !known.has(r.batch.id)))
}

// ---- The list ----
export const VIEWS = ['soon', 'expired', 'open', 'all'] as const
export type View = typeof VIEWS[number]
export const BUCKETS = ['expired', 'd30', 'd60', 'd90'] as const
export type Bucket = typeof BUCKETS[number] | 'later'
export type BatchRow = { id: string; productId: string; name: string; size: string | null; sku: string; location: string; lot: string; expiresOn: Date | null; daysLeft: number | null; receivedOn: Date; receivedQty: number; remaining: number; writtenOff: number; closedReason: string | null; note: string | null; value: number | null; measure: string }
// A batch is still good on the day it expires.
export async function batchList(input: { q: string; locationId: string; view: View; today: string; page: number; size: number }) {
  const { q, today } = input, soon = Prisma.sql`b."expiresOn" - ${today}::date`
  const from = Prisma.sql`FROM "StockBatch" b JOIN "Product" p ON p."id" = b."productId" LEFT JOIN "ProductVariant" v ON v."id" = b."variantId" JOIN "StoreLocation" l ON l."id" = b."locationId"
    WHERE (${input.locationId} = '' OR b."locationId" = ${input.locationId}) AND (${q} = '' OR strpos(lower(b."lot"), lower(${q})) > 0 OR strpos(lower(p."name"), lower(${q})) > 0 OR strpos(lower(COALESCE(v."sku", p."sku")), lower(${q})) > 0 OR COALESCE(v."barcode", p."barcode") = ${q} OR ${carries(q, Prisma.sql`p."id"`, Prisma.sql`v."id"`)})`
  const where = { soon: Prisma.sql`AND b."remaining" > 0 AND ${soon} <= 90`, expired: Prisma.sql`AND b."remaining" > 0 AND ${soon} < 0`, open: Prisma.sql`AND b."remaining" > 0`, all: Prisma.empty }[input.view]
  const [found, [{ n }]] = await Promise.all([
    db.$queryRaw<({ bucket: Bucket; batches: number; value: number } & Sums)[]>`SELECT CASE WHEN ${soon} < 0 THEN 'expired' WHEN ${soon} <= 30 THEN 'd30' WHEN ${soon} <= 60 THEN 'd60' WHEN ${soon} <= 90 THEN 'd90' ELSE 'later' END AS bucket,
      count(*)::int AS batches, ${SUMS(Prisma.sql`b."remaining"`, Prisma.sql`p."measure"`)}, COALESCE(sum(stock_worth(b."remaining", ${COST}, p."measure")), 0)::float8 AS value ${from} AND b."remaining" > 0 GROUP BY 1`,
    db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from} ${where}`,
  ])
  const pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<BatchRow[]>`SELECT b."id", b."productId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, l."name" AS location, b."lot", b."expiresOn", (${soon})::int AS "daysLeft", b."receivedOn", b."receivedQty", b."remaining", b."writtenOff", b."closedReason", b."note",
    p."measure", stock_worth(b."remaining", ${COST}, p."measure")::float8 AS value ${from} ${where} ORDER BY b."expiresOn" ${input.view === 'all' ? Prisma.sql`DESC` : Prisma.empty} NULLS LAST, b."receivedOn", b."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, page, pages, buckets: BUCKETS.map(bucket => ({ batches: 0, pieces: 0, KG: 0, L: 0, M: 0, value: 0, ...found.find(f => f.bucket === bucket), bucket })) }
}
