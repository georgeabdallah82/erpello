import { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// Stock: what is on each shelf. `moveStock` is the one place that changes how many there are, so the shelf, the
// history and (through the cost it keeps) the books always agree. An item is a product, or one of its sizes.
export type Tx = Prisma.TransactionClient
export type Unit = { productId: string; variantId: string | null }
export const unitKey = (u: Unit) => `${u.productId}:${u.variantId ?? ''}`
export const MAX_QUANTITY = 10_000_000
export const TIMES = { timeout: 30_000 }

export function readUnit(raw: unknown): Unit {
  const x = (raw ?? {}) as Record<string, unknown>
  return { productId: String(x.productId ?? '').slice(0, 64), variantId: x.variantId ? String(x.variantId).slice(0, 64) : null }
}
export function readQuantity(raw: unknown, min = 1): number {
  const n = typeof raw === 'number' ? raw : raw === '' || raw == null ? NaN : Number(raw)
  if (!Number.isInteger(n) || n < min || n > MAX_QUANTITY) throw userError(min ? 'stock.err.quantity' : 'stock.err.count', 400, undefined, { max: MAX_QUANTITY })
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
  p."trackInventory" AS tracked, p."status"::text AS status, COALESCE(v."costPrice", p."costPrice") AS cost FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id")`

// The shelf row of each item in one location, made at zero where there is none yet. Refuses an item that doesn't exist,
// isn't counted, or is a product that has sizes (stock is kept of the sizes), unless it already has a row there.
export async function shelves(tx: Tx, locationId: string, units: Unit[]): Promise<Map<string, string>> {
  const wanted = JSON.stringify([...units].sort((a, b) => unitKey(a).localeCompare(unitKey(b))).map(u => ({ ...u, id: crypto.randomUUID() })))
  await tx.$executeRaw`INSERT INTO "InventoryItem" ("id", "productId", "variantId", "locationId")
    SELECT w."id", u."productId", u."variantId", ${locationId} FROM jsonb_to_recordset(${wanted}::jsonb) AS w("id" text, "productId" text, "variantId" text)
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

export type Shelf = { id: string; productId: string; variantId: string | null; quantity: number; reserved: number; name: string; size: string | null; cost: number | null }
// Always locked in the same order, so two saves over the same items wait for each other and never block for good.
export async function lockShelves(tx: Tx, ids: string[]): Promise<Map<string, Shelf>> {
  if (!ids.length) return new Map()
  // The products first, shared: their costs stay as they are until this save ends (lib/costs.ts).
  await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "id" IN (SELECT i."productId" FROM "InventoryItem" i WHERE i."id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))) ORDER BY "id" FOR SHARE`
  const rows = await tx.$queryRaw<Shelf[]>`SELECT i."id", i."productId", i."variantId", i."quantity", i."reserved", p."name", v."name" AS size, COALESCE(v."costPrice", p."costPrice") AS cost
    FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
    WHERE i."id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) ORDER BY i."id" FOR UPDATE OF i`
  return new Map(rows.map(r => [r.id, r]))
}

// `costed`: stock found, lost or sent back, which the books follow at what the item costs now (empty when nobody said, which
// is not the same as nothing). A transfer is not: the company has as much as before. A delivery says itself what each
// piece cost.
type Move = { type: 'ADJUSTMENT' | 'DAMAGE' | 'TRANSFER' | 'RECEIPT' | 'RETURN'; reason: string | null; referenceId: string | null; actorId: string; costed: boolean }
export async function moveStock(tx: Tx, move: Move, lines: { inventoryId: string; delta: number; unitCost?: number }[]) {
  const work = lines.filter(l => l.delta !== 0)
  if (new Set(work.map(l => l.inventoryId)).size !== work.length) throw new Error('moveStock was given the same shelf twice')
  if (!work.length) return
  const shelf = await lockShelves(tx, work.map(l => l.inventoryId))
  for (const l of work) {
    const s = shelf.get(l.inventoryId)
    if (!s) throw userError('stock.err.item', 409)
    if (s.quantity + l.delta < s.reserved) throw userError('stock.err.short', 409, undefined, { name: sizeName(s.name, s.size), free: s.quantity - s.reserved, reserved: s.reserved })
    if (s.quantity + l.delta > MAX_QUANTITY) throw userError('stock.err.quantity', 400, undefined, { max: MAX_QUANTITY })
  }
  await tx.$executeRaw`UPDATE "InventoryItem" i SET "quantity" = i."quantity" + w.delta FROM jsonb_to_recordset(${JSON.stringify(work)}::jsonb) AS w("inventoryId" text, delta int) WHERE i."id" = w."inventoryId"`
  const { costed, ...own } = move
  await tx.inventoryMovement.createMany({ data: work.map(l => ({ ...own, inventoryId: l.inventoryId, quantity: l.delta, unitCost: l.unitCost ?? (costed ? shelf.get(l.inventoryId)!.cost : null) })) })
}

export async function nextNumber(tx: Tx, counter: string, prefix: string) {
  const [row] = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES (${counter}, 1, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + 1, "updatedAt" = now() RETURNING "value"`
  return `${prefix}-${String(row.value).padStart(5, '0')}`
}

// ---- One item, by hand ----
export const ADJUST_KINDS = ['count', 'add', 'remove', 'damage'] as const
export type AdjustKind = typeof ADJUST_KINDS[number]
// count: how many are there now. `seen` is what the page showed: if stock moved since, the person looks again.
export async function adjustStock(actorId: string, input: { unit: Unit; locationId: unknown; kind: unknown; quantity: unknown; reason: unknown; seen: unknown }) {
  const kind = ADJUST_KINDS.find(k => k === input.kind), reason = String(input.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!kind) throw userError('error.invalid')
  const n = readQuantity(input.quantity, kind === 'count' ? 0 : 1)
  if (reason.length < 3) throw userError('stock.err.reason')
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), id = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!
    const { quantity } = (await lockShelves(tx, [id])).get(id)!
    if (kind === 'count' && quantity !== input.seen) throw userError('stock.err.moved', 409, undefined, { quantity })
    const delta = kind === 'count' ? n - quantity : kind === 'add' ? n : -n
    if (!delta) throw userError('stock.err.same')
    await moveStock(tx, { type: kind === 'damage' ? 'DAMAGE' : 'ADJUSTMENT', reason, referenceId: null, actorId, costed: true }, [{ inventoryId: id, delta }])
    return { inventoryId: id, delta, quantity: quantity + delta, location: location.name }
  }, TIMES)
}
export async function setLowLevel(input: { unit: Unit; locationId: unknown; level: unknown }) {
  const level = readQuantity(input.level, 0)
  return db.$transaction(async tx => {
    const location = await openLocation(tx, input.locationId), id = (await shelves(tx, location.id, [input.unit])).get(unitKey(input.unit))!
    await tx.inventoryItem.update({ where: { id }, data: { lowStockThreshold: level } })
    return { inventoryId: id, level }
  }, TIMES)
}
