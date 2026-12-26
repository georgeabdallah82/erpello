import { Prisma } from '@prisma/client'
import { addToCosts, holdProducts } from '@/lib/costs'
import { MAX_DELIVERIES, SPLITS, splitAmount, type Split } from '@/lib/landed'
import { scaleOf } from '@/lib/measures'
import { db } from '@/lib/prisma'
import type { Tx, Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Freight and customs in the cost of the goods (docs/decisions/014-landed-cost.md). Such a bill names the deliveries it is
// for. Each item gets its part, by value or by pieces (a kilo counts as one). What is still in stock then costs more; the part of what is already
// gone stays a cost of what was sold. Called inside the bill's own save, which holds the supplier.
export function readLanded(raw: unknown): { by: Split; receipts: string[] } | null {
  if (raw == null) return null
  const { by, receipts } = raw as { by?: unknown; receipts?: unknown }, split = SPLITS.find(s => s === by)
  if (!split || !Array.isArray(receipts)) throw userError('error.invalid')
  const ids = [...new Set(receipts.map(String))]
  if (!ids.length) throw userError('landed.err.none')
  if (ids.length > MAX_DELIVERIES) throw userError('landed.err.tooMany', 400, undefined, { max: MAX_DELIVERIES })
  return { by: split, receipts: ids }
}

// How many pieces of a delivery's line are still in stock. What came last is taken to leave last, so a delivery's pieces are
// what is there beyond everything received after it.
const LEFT = Prisma.sql`GREATEST(0, LEAST(l."quantity", cost_pieces(l."productId", l."variantId") - COALESCE((SELECT sum(x."quantity") FROM "PurchaseReceiptLine" x JOIN "PurchaseReceipt" y ON y."id" = x."receiptId"
  WHERE x."productId" = l."productId" AND x."variantId" IS NOT DISTINCT FROM l."variantId" AND (y."createdAt", y."id") > (r."createdAt", r."id")), 0)))::int`

// The deliveries' lines, their products held. Before the bill takes its number: a delivery holds its products first too, so the
// two never wait for each other.
export async function holdLanded(tx: Tx, receipts: string[]) {
  const lines = await tx.purchaseReceiptLine.findMany({ where: { receiptId: { in: receipts } }, orderBy: { id: 'asc' } })
  if (new Set(lines.map(l => l.receiptId)).size !== receipts.length) throw userError('landed.err.gone', 404)
  await holdProducts(tx, lines.map(l => l.productId))
  return lines
}
export async function addLanded(tx: Tx, bill: { id: string; number: string }, goods: number, { by, receipts }: { by: Split; receipts: string[] }, lines: Awaited<ReturnType<typeof holdLanded>>) {
  const parts = splitAmount(goods, lines.map(l => (by === 'VALUE' ? l.total : l.quantity / scaleOf(l.measure))))
  if (!parts) throw userError('landed.err.free')
  const rows = await tx.$queryRaw<{ id: string; left: number }[]>`SELECT l."id", CASE WHEN ${COST_KNOWN} THEN ${LEFT} ELSE 0 END AS left FROM "PurchaseReceiptLine" l JOIN "PurchaseReceipt" r ON r."id" = l."receiptId" JOIN "Product" p ON p."id" = l."productId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId"
    WHERE l."receiptId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(receipts)}::jsonb))`, left = new Map(rows.map(r => [r.id, r.left]))
  const landed = lines.map((l, i) => ({ billId: bill.id, receiptLineId: l.id, amount: parts[i], pieces: left.get(l.id) ?? 0 }))
  await tx.landedCost.createMany({ data: landed })
  await addToCosts(tx, 'landed', bill.number, lines.map((l, i) => ({ productId: l.productId, variantId: l.variantId, value: landed[i].amount * landed[i].pieces / l.quantity })))
}
// An item whose cost nobody knows, or a size that is gone, carries nothing.
const COST_KNOWN = Prisma.sql`(l."variantId" IS NULL OR v."id" IS NOT NULL) AND COALESCE(v."costPrice", p."costPrice") IS NOT NULL`

// The bill was a mistake: what it added comes off the pieces that carried it and are still there.
export async function removeLanded(tx: Tx, bill: { id: string; number: string }) {
  const units = await tx.landedCost.findMany({ where: { billId: bill.id }, select: { receiptLine: { select: { productId: true } } } })
  await holdProducts(tx, units.map(u => u.receiptLine.productId))
  const rows = await tx.$queryRaw<(Unit & { value: number })[]>`SELECT l."productId", l."variantId", -(c."amount"::float8 * LEAST(c."pieces", ${LEFT}) / l."quantity") AS value FROM "LandedCost" c JOIN "PurchaseReceiptLine" l ON l."id" = c."receiptLineId" JOIN "PurchaseReceipt" r ON r."id" = l."receiptId" WHERE c."billId" = ${bill.id}`
  await addToCosts(tx, 'landed_void', bill.number, rows)
}

// ---- Reading ----
// What a bill is part of: each item's share, and how much of the bill the stock carries.
export type LandedRow = { id: string; name: string; size: string | null; sku: string; receipt: string; orderId: string; quantity: number; amount: number; measure: string }
export async function landedOf(bill: { id: string; number: string }) {
  const [rows, [{ stocked }]] = await Promise.all([
    db.$queryRaw<LandedRow[]>`SELECT c."id", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, r."number" AS receipt, r."purchaseOrderId" AS "orderId", l."quantity", l."measure", c."amount"
      FROM "LandedCost" c JOIN "PurchaseReceiptLine" l ON l."id" = c."receiptLineId" JOIN "PurchaseReceipt" r ON r."id" = l."receiptId" JOIN "Product" p ON p."id" = l."productId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId" WHERE c."billId" = ${bill.id} ORDER BY r."number", p."name", v."name", c."id"`,
    db.$queryRaw<{ stocked: number }[]>`SELECT COALESCE(sum("valueChange"), 0)::float8 AS stocked FROM "ProductCostChange" WHERE "source" = 'landed' AND "reference" = ${bill.number}`,
  ])
  return { rows, stocked }
}
// What was added to each of these deliveries, by bill.
export const landedOn = (receipts: string[]) => db.$queryRaw<{ receiptId: string; billId: string; number: string; supplier: string; amount: number }[]>`SELECT l."receiptId", b."id" AS "billId", b."number", s."name" AS supplier, sum(c."amount")::float8 AS amount
  FROM "LandedCost" c JOIN "SupplierBill" b ON b."id" = c."billId" AND b."voidedAt" IS NULL JOIN "Supplier" s ON s."id" = b."supplierId" JOIN "PurchaseReceiptLine" l ON l."id" = c."receiptLineId" WHERE l."receiptId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(receipts)}::jsonb)) GROUP BY 1, 2, 3, 4 ORDER BY b."number"`
// The deliveries to choose from: the latest, and the one asked for.
export type DeliveryChoice = { id: string; number: string; day: string; supplier: string; goods: number; pieces: number }
export const deliveryChoices = (asked = '') => db.$queryRaw<DeliveryChoice[]>`SELECT r."id", r."number", to_char(r."receivedOn", 'YYYY-MM-DD') AS day, COALESCE(s."name", '') AS supplier, r."goodsTotal" AS goods, (SELECT sum(l."quantity"::numeric / measure_scale(l."measure")) FROM "PurchaseReceiptLine" l WHERE l."receiptId" = r."id")::float8 AS pieces
  FROM "PurchaseReceipt" r JOIN "PurchaseOrder" o ON o."id" = r."purchaseOrderId" LEFT JOIN "Supplier" s ON s."id" = o."supplierId" ORDER BY (r."id" = ${asked}) DESC, r."receivedOn" DESC, r."createdAt" DESC LIMIT 200`
