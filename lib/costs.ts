import { Prisma } from '@prisma/client'
import { scaleOf } from '@/lib/measures'
import { unitKey, type Tx, type Unit } from '@/lib/stock'

// What each item costs. A delivery moves it to the average of what was there and what arrived, by pieces, and every
// stock movement then leaves at that cost (docs/decisions/012-average-cost.md). The database writes the history of every
// change, with what it did to the value of the stock, and the books post that.

// The cost of an item, where "p" is the product and "v" its size: the size's own, or the product's.
export const COST = Prisma.sql`COALESCE(v."costPrice", p."costPrice")`

// The new average, when `received` pieces worth `value` join `onHand` pieces at `oldCost`. With nothing there, or no
// cost known for what is there, it is the delivery's. `scale`: 1000 for weighed goods, whose cost is for a whole kilo. Free goods count: ten at $10 and ten free cost $5 each.
export function averageCost(oldCost: number | null, onHand: number, received: number, value: number, scale = 1): number | null {
  if (received <= 0) return oldCost
  return oldCost === null || onHand <= 0 ? Math.round(value * scale / received) : Math.round((onHand * oldCost + value * scale) / (onHand + received))
}

// Products held until the save ends, always in the same order. Whoever changes a product holds it like this; whoever moves
// stock shares it (lockShelves), so a cost never changes under a movement and two saves never block each other for good.
export async function holdProducts(tx: Pick<Tx, '$queryRaw'>, ids: string[]) {
  if (ids.length) await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) ORDER BY ("measure" = 'PIECE'), "id" FOR NO KEY UPDATE`
}

// Called in the delivery's own save, after its stock is on the shelf. The products are already held.
export async function averageIn(tx: Tx, reference: string, lines: (Unit & { quantity: number; total: number })[]) {
  const units = new Map<string, Unit & { received: number; value: number }>()
  for (const { productId, variantId, quantity, total } of lines) { const u = units.get(unitKey({ productId, variantId })) ?? { productId, variantId, received: 0, value: 0 }; units.set(unitKey(u), { ...u, received: u.received + quantity, value: u.value + total }) }
  const rows = await tx.$queryRaw<{ productId: string; variantId: string | null; received: number; value: number; cost: number | null; pieces: number; measure: string }[]>`SELECT w.*, p."measure", ${COST} AS cost, cost_pieces(p."id", w."variantId")::float8 AS pieces
    FROM jsonb_to_recordset(${JSON.stringify([...units.values()])}::jsonb) AS w("productId" text, "variantId" text, received int, value float8) JOIN "Product" p ON p."id" = w."productId" LEFT JOIN "ProductVariant" v ON v."id" = w."variantId"`
  await writeCosts(tx, 'receipt', reference, rows.map(r => ({ ...r, next: averageCost(r.cost, r.pieces - r.received, r.received, r.value, scaleOf(r.measure)) })))
}

// Freight and customs (lib/landed-server.ts): `value` more, or less, for the pieces there are. An item without a cost, or
// with no pieces left, has nothing to carry it.
export async function addToCosts(tx: Tx, source: 'landed' | 'landed_void', reference: string, added: (Unit & { value: number })[]) {
  const rows = await tx.$queryRaw<(Unit & { value: number; cost: number | null; pieces: number; measure: string })[]>`SELECT p."measure", w."productId", w."variantId", sum(w.value)::float8 AS value, ${COST} AS cost, cost_pieces(w."productId", w."variantId")::float8 AS pieces
    FROM jsonb_to_recordset(${JSON.stringify(added)}::jsonb) AS w("productId" text, "variantId" text, value float8) JOIN "Product" p ON p."id" = w."productId" LEFT JOIN "ProductVariant" v ON v."id" = w."variantId" WHERE w."variantId" IS NULL OR v."id" IS NOT NULL GROUP BY 1, 2, 3, v."costPrice", p."costPrice"`
  const changes = rows.flatMap(r => {
    if (r.cost === null || r.pieces <= 0) return []
    const next = Math.max(0, Math.round((r.pieces * r.cost + r.value * scaleOf(r.measure)) / r.pieces))
    return next === r.cost ? [] : [{ productId: r.productId, variantId: r.variantId, cost: r.cost, next, received: null, value: null }]
  })
  if (changes.length) await writeCosts(tx, source, reference, changes)
}

// Saves new costs with their lines of history.
async function writeCosts(tx: Tx, source: string, reference: string, rows: (Unit & { cost: number | null; next: number | null; received: number | null; value: number | null })[]) {
  const changes = JSON.stringify(rows), now = new Date()
  await tx.$executeRaw`SELECT set_config('app.cost_source', 'receipt', true)`
  await tx.$executeRaw`UPDATE "ProductVariant" v SET "costPrice" = w.next FROM jsonb_to_recordset(${changes}::jsonb) AS w("variantId" text, next int) WHERE v."id" = w."variantId" AND v."costPrice" IS DISTINCT FROM w.next`
  // A product page open since before can't save the old cost back over it.
  await tx.$executeRaw`UPDATE "Product" p SET "costPrice" = CASE WHEN w.own THEN w.next ELSE p."costPrice" END, "updatedAt" = ${now} FROM (SELECT x."productId", bool_or(x."variantId" IS NULL) AS own, max(x.next) FILTER (WHERE x."variantId" IS NULL) AS next
    FROM jsonb_to_recordset(${changes}::jsonb) AS x("productId" text, "variantId" text, next int) GROUP BY 1) w WHERE p."id" = w."productId"`
  await tx.$executeRaw`SELECT set_config('app.cost_source', '', true)`
  await tx.$queryRaw`SELECT count(record_cost_change(w."productId", w."variantId", w.cost, w.next, ${source}, ${reference}, w.received, w.value)::text)::int AS n
    FROM jsonb_to_recordset(${changes}::jsonb) AS w("productId" text, "variantId" text, cost int, next int, received int, value bigint)`
}
