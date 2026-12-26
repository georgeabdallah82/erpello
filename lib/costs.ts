import { Prisma } from '@prisma/client'
import { unitKey, type Tx, type Unit } from '@/lib/stock'

// What each item costs. A delivery moves it to the average of what was there and what arrived, by pieces, and every
// stock movement then leaves at that cost (docs/decisions/012-average-cost.md). The database writes the history of every
// change, with what it did to the value of the stock, and the books post that.

// The cost of an item, where "p" is the product and "v" its size: the size's own, or the product's.
export const COST = Prisma.sql`COALESCE(v."costPrice", p."costPrice")`

// The new average, when `received` pieces worth `value` join `onHand` pieces at `oldCost`. With nothing there, or no
// cost known for what is there, it is the delivery's. Free goods count: ten at $10 and ten free cost $5 each.
export function averageCost(oldCost: number | null, onHand: number, received: number, value: number): number | null {
  if (received <= 0) return oldCost
  return oldCost === null || onHand <= 0 ? Math.round(value / received) : Math.round((onHand * oldCost + value) / (onHand + received))
}

// Products held until the save ends, always in the same order. Whoever changes a product holds it like this; whoever moves
// stock shares it (lockShelves), so a cost never changes under a movement and two saves never block each other for good.
export async function holdProducts(tx: Pick<Tx, '$queryRaw'>, ids: string[]) {
  if (ids.length) await tx.$queryRaw`SELECT 1 AS ok FROM "Product" WHERE "id" IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)) ORDER BY "id" FOR NO KEY UPDATE`
}

// Called in the delivery's own save, after its stock is on the shelf. The products are already held.
export async function averageIn(tx: Tx, reference: string, lines: (Unit & { quantity: number; unitCost: number })[]) {
  const units = new Map<string, Unit & { received: number; value: number }>()
  for (const { productId, variantId, quantity, unitCost } of lines) { const u = units.get(unitKey({ productId, variantId })) ?? { productId, variantId, received: 0, value: 0 }; units.set(unitKey(u), { ...u, received: u.received + quantity, value: u.value + quantity * unitCost }) }
  const rows = await tx.$queryRaw<{ productId: string; variantId: string | null; received: number; value: number; cost: number | null; pieces: number }[]>`SELECT w.*, ${COST} AS cost, cost_pieces(p."id", w."variantId")::float8 AS pieces
    FROM jsonb_to_recordset(${JSON.stringify([...units.values()])}::jsonb) AS w("productId" text, "variantId" text, received int, value float8) JOIN "Product" p ON p."id" = w."productId" LEFT JOIN "ProductVariant" v ON v."id" = w."variantId"`
  const changes = JSON.stringify(rows.map(r => ({ ...r, next: averageCost(r.cost, r.pieces - r.received, r.received, r.value) }))), now = new Date()
  await tx.$executeRaw`SELECT set_config('app.cost_source', 'receipt', true)`
  await tx.$executeRaw`UPDATE "ProductVariant" v SET "costPrice" = w.next FROM jsonb_to_recordset(${changes}::jsonb) AS w("variantId" text, next int) WHERE v."id" = w."variantId" AND v."costPrice" IS DISTINCT FROM w.next`
  // A product page open since before the delivery can't save the old cost back over it.
  await tx.$executeRaw`UPDATE "Product" p SET "costPrice" = CASE WHEN w.own THEN w.next ELSE p."costPrice" END, "updatedAt" = ${now} FROM (SELECT x."productId", bool_or(x."variantId" IS NULL) AS own, max(x.next) FILTER (WHERE x."variantId" IS NULL) AS next
    FROM jsonb_to_recordset(${changes}::jsonb) AS x("productId" text, "variantId" text, next int) GROUP BY 1) w WHERE p."id" = w."productId"`
  await tx.$executeRaw`SELECT set_config('app.cost_source', '', true)`
  await tx.$queryRaw`SELECT count(record_cost_change(w."productId", w."variantId", w.cost, w.next, 'receipt', ${reference}, w.received, w.value)::text)::int AS n
    FROM jsonb_to_recordset(${changes}::jsonb) AS w("productId" text, "variantId" text, cost int, next int, received int, value bigint)`
}
