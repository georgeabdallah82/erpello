import { Prisma } from '@prisma/client'
import { inUnits, measureOf, scaleOf, type Measure } from '@/lib/measures'
import { worth } from '@/lib/packs'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// Stock: what is on each shelf. `moveStock` is the one place that changes how many there are, so the shelf, the
// history and (through the cost it keeps) the books always agree. An item is a product, or one of its sizes.
export type Tx = Prisma.TransactionClient
export type Unit = { productId: string; variantId: string | null }
export const unitKey = (u: Unit) => `${u.productId}:${u.variantId ?? ''}`
// Weighed goods are in thousandths: 900,000 kg.
export const MAX_QUANTITY = 10_000_000, MAX_WEIGHT = 900_000_000
export const mostOf = (measure: string | null | undefined) => (scaleOf(measure) === 1 ? MAX_QUANTITY : MAX_WEIGHT)
export const TIMES = { timeout: 30_000 }

export function readUnit(raw: unknown): Unit {
  const x = (raw ?? {}) as Record<string, unknown>
  return { productId: String(x.productId ?? '').slice(0, 64), variantId: x.variantId ? String(x.variantId).slice(0, 64) : null }
}
// The item a quantity is about, with what the page counted it in. `shelves` refuses it if the product is counted in something
// else, so a page opened before that changed never turns 5 pieces into 5 grams.
export const readItem = (raw: unknown): Unit & { measure: Measure } => ({ ...readUnit(raw), measure: measureOf((raw as { measure?: unknown } | null)?.measure) })
export function readQuantity(raw: unknown, min = 1, measure?: Measure): number {
  const max = mostOf(measure)
  const n = typeof raw === 'number' ? raw : raw === '' || raw == null ? NaN : Number(raw)
  if (!Number.isInteger(n) || n < min || n > max) throw userError(min ? 'stock.err.quantity' : 'stock.err.count', 400, undefined, { max: inUnits(max, measure) })
  return n
}
export const sizeName = (product: string, size: string | null) => (size ? `${product} (${size})` : product)

// The location, held as it is until this save ends, so it can't be turned off in the middle of it.
export async function openLocation(tx: Tx, id: unknown) {
  const [found] = await tx.$queryRaw<{ id: string; name: string; status: string }[]>`SELECT "id", "name", "status"::text FROM "StoreLocation" WHERE "id" = ${String(id ?? '')} FOR SHARE`
  if (!found) throw userError('locations.err.choose')
  if (found.status !== 'ACTIVE') throw userError('locations.err.off', 409, undefined, { name: found.name })
  return found
}

// Every item stock can be kept of: a product without sizes, or each size. Used inside other queries as "u".
export const UNITS = Prisma.sql`(SELECT p."id" AS "productId", v."id" AS "variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END AS barcode,
  p."trackInventory" AS tracked, p."serials", p."status"::text AS status, COALESCE(v."costPrice", p."costPrice") AS cost, p."measure" FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id")`

// Whether one of an item's other barcodes, on the piece or on a pack, is this one.
export const carries = (code: string, productId: Prisma.Sql, variantId: Prisma.Sql) => Prisma.sql`EXISTS (SELECT 1 FROM "ProductBarcode" c WHERE c."code" = ${code} AND c."productId" = ${productId} AND c."variantId" IS NOT DISTINCT FROM ${variantId})`

// The shelf row of each item in one location, made at zero where there is none yet. Refuses an item that doesn't exist,
// isn't counted, or is a product that has sizes (stock is kept of the sizes), unless it already has a row there.
export async function shelves(tx: Tx, locationId: string, units: (Unit & { measure?: Measure })[]): Promise<Map<string, string>> {
  // Held so that what they are counted in can't change before this save ends.
  const said = await tx.$queryRaw<{ id: string; name: string; measure: string }[]>`SELECT "id", "name", "measure" FROM "Product" WHERE "id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(units.map(u => u.productId))}::jsonb)) ORDER BY "id" FOR KEY SHARE`, counted = new Map(said.map(p => [p.id, p]))
  for (const u of units) { const p = counted.get(u.productId); if (u.measure && p && p.measure !== u.measure) throw userError('measure.err.changed', 409, undefined, { name: p.name }) }
  const wanted = JSON.stringify([...units].sort((a, b) => unitKey(a).localeCompare(unitKey(b))).map(u => ({ ...u, id: crypto.randomUUID() })))
  await tx.$executeRaw`INSERT INTO "InventoryItem" ("id", "productId", "variantId", "locationId", "lowStockThreshold")
    SELECT w."id", u."productId", u."variantId", ${locationId}, 5 * measure_scale(u."measure") FROM jsonb_to_recordset(${wanted}::jsonb) AS w("id" text, "productId" text, "variantId" text)
    JOIN ${UNITS} u ON u."productId" = w."productId" AND u."variantId" IS NOT DISTINCT FROM w."variantId" WHERE u.tracked ORDER BY u."productId", u."variantId"
    ON CONFLICT ("productId", "variantId", "locationId") DO NOTHING`
  const rows = await tx.$queryRaw<{ id: string; productId: string; variantId: string | null }[]>`SELECT i."id", i."productId", i."variantId" FROM "InventoryItem" i
    JOIN jsonb_to_recordset(${wanted}::jsonb) AS w("productId" text, "variantId" text) ON i."productId" = w."productId" AND i."variantId" IS NOT DISTINCT FROM w."variantId" WHERE i."locationId" = ${locationId}`
  const found = new Map(rows.map(r => [unitKey(r), r.id])), missing = units.find(u => !found.has(unitKey(u)))
  if (missing) {
    const product = await tx.product.findUnique({ where: { id: missing.productId }, select: { name: true } })
    throw userError(product ? 'stock.err.notCounted' : 'stock.err.item', 409, undefined, { name: product?.name ?? '' })
  }
  return found
}

export type Shelf = { id: string; productId: string; variantId: string | null; quantity: number; reserved: number; name: string; size: string | null; cost: number | null; measure: string }
// Always locked in the same order, so two saves over the same items wait for each other and never block for good.
export async function lockShelves(tx: Tx, ids: string[]): Promise<Map<string, Shelf>> {
  if (!ids.length) return new Map()
  // The products first, shared: their costs stay as they are until this save ends (lib/costs.ts).
  // Weighed goods one save at a time: what each is worth is rounded for all there is of it, everywhere. They come first, as in
  // holdProducts, so nobody waits in a circle.
  const products = Prisma.sql`"id" IN (SELECT i."productId" FROM "InventoryItem" i WHERE i."id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))) ORDER BY "id"`
  await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "measure" <> 'PIECE' AND ${products} FOR NO KEY UPDATE`
  await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "measure" = 'PIECE' AND ${products} FOR SHARE`
  const rows = await tx.$queryRaw<Shelf[]>`SELECT i."id", i."productId", i."variantId", i."quantity", i."reserved", p."name", v."name" AS size, COALESCE(v."costPrice", p."costPrice") AS cost, p."measure"
    FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
    WHERE i."id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) ORDER BY i."id" FOR UPDATE OF i`
  return new Map(rows.map(r => [r.id, r]))
}

// `costed`: stock found, lost, sold or sent back, which the books follow at what the item costs now (empty when nobody said, which
// is not the same as nothing). A transfer is not: the company has as much as before. A delivery says itself what each
// piece cost.
type Move = { type: 'SALE_FULFILLMENT' | 'ADJUSTMENT' | 'DAMAGE' | 'TRANSFER' | 'RECEIPT' | 'RETURN'; reason: string | null; referenceId: string | null; actorId: string | null; costed: boolean }
export async function moveStock(tx: Tx, move: Move, lines: { inventoryId: string; delta: number; unitCost?: number; value?: number }[]) {
  const work = lines.filter(l => l.delta !== 0)
  if (new Set(work.map(l => l.inventoryId)).size !== work.length) throw new Error('moveStock was given the same shelf twice')
  if (!work.length) return
  const shelf = await lockShelves(tx, work.map(l => l.inventoryId))
  for (const l of work) {
    const s = shelf.get(l.inventoryId)
    if (!s) throw userError('stock.err.item', 409)
    if (s.quantity + l.delta < s.reserved) throw userError('stock.err.short', 409, undefined, { name: sizeName(s.name, s.size), free: inUnits(s.quantity - s.reserved, s.measure), reserved: inUnits(s.reserved, s.measure) })
    if (s.quantity + l.delta > mostOf(s.measure)) throw userError('stock.err.quantity', 400, undefined, { max: inUnits(mostOf(s.measure), s.measure) })
  }
  // What a movement of weighed goods is worth: what all of the item was worth before, less what it is worth after.
  const weighed = move.costed ? work.filter(l => scaleOf(shelf.get(l.inventoryId)!.measure) !== 1) : [], total = new Map<string, number>()
  if (weighed.length) for (const r of await tx.$queryRaw<(Unit & { n: number })[]>`SELECT DISTINCT i."productId", i."variantId", item_pieces(i."productId", i."variantId")::float8 AS n FROM "InventoryItem" i WHERE i."id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(weighed.map(l => l.inventoryId))}::jsonb))`) total.set(unitKey(r), r.n)
  const valueOf = (l: typeof work[number]) => {
    const s = shelf.get(l.inventoryId)!
    if (!move.costed || s.cost === null) return l.value ?? null
    if (scaleOf(s.measure) === 1) return l.delta * s.cost
    const before = total.get(unitKey(s))!, after = before + l.delta
    total.set(unitKey(s), after)
    return worth(after, s.cost, s.measure) - worth(before, s.cost, s.measure)
  }
  const values = work.map(valueOf)
  await tx.$executeRaw`UPDATE "InventoryItem" i SET "quantity" = i."quantity" + w.delta FROM jsonb_to_recordset(${JSON.stringify(work)}::jsonb) AS w("inventoryId" text, delta int) WHERE i."id" = w."inventoryId"`
  const { costed, ...own } = move
  await tx.inventoryMovement.createMany({ data: work.map((l, n) => ({ ...own, value: values[n], inventoryId: l.inventoryId, quantity: l.delta, unitCost: l.unitCost ?? (costed ? shelf.get(l.inventoryId)!.cost : null) })) })
  // Numbered pieces say which they are before they leave (lib/serials-server.ts).
  const left = work.filter(l => l.delta < 0).map(l => l.inventoryId)
  if (left.length) await fitsSerials(tx, left, 'serials.err.which')
}

// Never more numbers than pieces. The database checks it too; here the person reads what to do.
export async function fitsSerials(tx: Tx, inventoryIds: string[], key: 'serials.err.room' | 'serials.err.which') {
  const [bad] = await tx.$queryRaw<{ name: string; size: string | null; quantity: number }[]>`SELECT p."name", v."name" AS size, i."quantity" FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
    WHERE i."id" IN (${Prisma.join(inventoryIds)}) AND (SELECT count(*) FROM "SerialNumber" s WHERE s."inventoryId" = i."id") > i."quantity" LIMIT 1`
  if (bad) throw userError(key, 409, 'SERIALS', { name: sizeName(bad.name, bad.size), count: bad.quantity })
}

// `prefix`: what the company has not changed (lib/papers.ts).
export async function nextNumber(tx: Tx, counter: string, prefix: string) {
  const [row] = await tx.$queryRaw<{ value: number; own: string | null }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES (${counter}, 1, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value", (SELECT p."prefix" FROM "PaperSetting" p WHERE p."kind" = ${counter}) AS own`
  return `${row.own ?? prefix}-${String(row.value).padStart(5, '0')}`
}

// ---- One item, by hand ----
export const ADJUST_KINDS = ['count', 'add', 'remove', 'damage'] as const
export type AdjustKind = typeof ADJUST_KINDS[number]
// count: how many are there now. `seen` is what the page showed: if stock moved since, the person looks again.
export async function adjustStock(actorId: string, input: { unit: Unit & { measure?: Measure }; locationId: unknown; kind: unknown; quantity: unknown; reason: unknown; seen: unknown }) {
  const kind = ADJUST_KINDS.find(k => k === input.kind), reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!kind) throw userError('error.invalid')
  const n = readQuantity(input.quantity, kind === 'count' ? 0 : 1, input.unit.measure)
  if (reason.length < 3) throw userError('stock.err.reason')
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), id = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!
    const { quantity, measure } = (await lockShelves(tx, [id])).get(id)!
    if (kind === 'count' && quantity !== input.seen) throw userError('stock.err.moved', 409, undefined, { quantity: inUnits(quantity, measure) })
    const delta = kind === 'count' ? n - quantity : kind === 'add' ? n : -n
    if (!delta) throw userError('stock.err.same')
    await moveStock(tx, { type: kind === 'damage' ? 'DAMAGE' : 'ADJUSTMENT', reason, referenceId: null, actorId, costed: true }, [{ inventoryId: id, delta }])
    return { inventoryId: id, delta, quantity: quantity + delta, location: location.name }
  }, TIMES)
}
export async function setLowLevel(input: { unit: Unit & { measure?: Measure }; locationId: unknown; level: unknown }) {
  const level = readQuantity(input.level, 0, input.unit.measure)
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), id = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!
    await tx.inventoryItem.update({ where: { id }, data: { lowStockThreshold: level } })
    return { inventoryId: id, level }
  }, TIMES)
}
