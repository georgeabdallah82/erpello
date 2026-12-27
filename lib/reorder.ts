import { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'
import { scaleOf } from '@/lib/measures'
import { share, type Pack } from '@/lib/packs'
import { MAX_TOTAL, addItems, goodsTotal, readLines, type Line } from '@/lib/purchase-orders'
import { ownPrices, pricesOf } from '@/lib/supplier-prices'
import { theirPrice, theirPriceForOne, type TheirPrice } from '@/lib/their-prices'
import { TIMES, UNITS, nextNumber, openLocation, readItem, readUnit, shelves, unitKey, type Tx, type Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// What to reorder: how fast each item sells, how long what is left lasts, and how many to buy so it lasts the chosen
// number of days. What is already ordered or on its way between locations counts as there, so nothing is bought twice.
export const SALES_DAYS = 30
export const COVER_DAYS = [14, 30, 60] as const
export type ReorderStock = Unit & { name: string; size: string | null; sku: string; supplier: string | null; free: number; coming: number; low: number; sold: number; cost: number | null; measure: string }
export type ReorderRow = ReorderStock & { daysLeft: number | null; suggested: number }

// Sold out first, then what runs out soonest. `daysLeft` is empty when nothing sold: there is no way to tell.
export function reorderList(stock: ReorderStock[], coverDays: number): ReorderRow[] {
  const rows = stock.flatMap(s => {
    const perDay = Math.max(0, s.sold) / SALES_DAYS, have = s.free + s.coming, low = have <= s.low
    // Whole kilos: nobody orders 3.487.
    const whole = scaleOf(s.measure), suggested = Math.ceil(Math.max(0, Math.ceil(perDay * coverDays) - have, low ? s.low + 1 - have : 0) / whole) * whole
    return suggested ? [{ ...s, suggested, daysLeft: perDay ? Math.floor(Math.max(0, s.free) / perDay) : null }] : []
  })
  const end = (r: ReorderRow) => (r.free <= 0 ? -1 : r.daysLeft ?? Infinity)
  return rows.sort((a, b) => (end(a) === end(b) ? 0 : end(a) - end(b)) || b.sold - a.sold || a.name.localeCompare(b.name) || (a.size ?? '').localeCompare(b.size ?? ''))
}

// Ordered and not yet here (drafts too), and on its way between two locations.
const COMING = Prisma.sql`(SELECT "productId", "variantId", sum(n)::int AS n FROM (
    SELECT i."productId", i."variantId", i."quantityOrdered" - i."quantityReceived" AS n FROM "PurchaseOrderItem" i JOIN "PurchaseOrder" o ON o."id" = i."purchaseOrderId" WHERE o."status" IN ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED')
    UNION ALL SELECT i."productId", i."variantId", i."quantity" FROM "InventoryTransferItem" i JOIN "InventoryTransfer" t ON t."id" = i."transferId" WHERE t."status" = 'IN_TRANSIT') x GROUP BY 1, 2)`

export async function whatToReorder(coverDays: number) {
  const since = new Date(Date.now() - SALES_DAYS * 86_400_000)
  const stock = await db.$queryRaw<ReorderStock[]>`WITH waiting AS (SELECT l."productId", l."variantId", sum(l."quantity" - l."delivered" - l."reserved")::int AS n FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o."id" = l."orderId" WHERE o."kind" = 'ORDER' AND o."status" = 'OPEN' AND l."productId" IS NOT NULL GROUP BY 1, 2),
      -- What customers ordered and there wasn't enough of is owed to them: it is no longer free.
      shelf AS (SELECT i."productId", i."variantId", (sum(i."quantity" - i."reserved") - COALESCE(max(w.n), 0))::int AS free, max(i."lowStockThreshold") AS low FROM "InventoryItem" i LEFT JOIN waiting w ON w."productId" = i."productId" AND w."variantId" IS NOT DISTINCT FROM i."variantId" GROUP BY 1, 2),
      coming AS ${COMING},
      sold AS (SELECT i."productId", i."variantId", (-sum(m."quantity"))::int AS n FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" WHERE m."type" IN ('SALE_FULFILLMENT', 'RETURN') AND m."createdAt" >= ${since} GROUP BY 1, 2)
    SELECT u."productId", u."variantId", u.name, u.size, u.sku, p."vendor" AS supplier, s.free, COALESCE(c.n, 0) AS coming, s.low, COALESCE(d.n, 0) AS sold, u.cost, u."measure" FROM ${UNITS} u JOIN "Product" p ON p."id" = u."productId"
      JOIN shelf s ON s."productId" = u."productId" AND s."variantId" IS NOT DISTINCT FROM u."variantId"
      LEFT JOIN coming c ON c."productId" = u."productId" AND c."variantId" IS NOT DISTINCT FROM u."variantId" LEFT JOIN sold d ON d."productId" = u."productId" AND d."variantId" IS NOT DISTINCT FROM u."variantId"
    WHERE u.tracked AND u.status = 'ACTIVE' AND (d.n > 0 OR s.free + COALESCE(c.n, 0) <= s.low)`
  const rows = reorderList(stock, coverDays), last = await lastCosts(db, rows), prices = await ownPrices(db, rows.map(r => r.productId))
  return rows.map(r => ({ ...r, cost: theirPriceForOne(prices, r, r.measure) ?? last.get(unitKey(r)) ?? r.cost }))
}

// The last cost paid for each item, from the deliveries.
export async function lastCosts(tx: Pick<Tx, '$queryRaw'>, units: Unit[]): Promise<Map<string, number>> {
  const rows = await tx.$queryRaw<(Unit & { unitCost: number })[]>`SELECT DISTINCT ON (l."productId", l."variantId") l."productId", l."variantId", l."unitCost" FROM "PurchaseReceiptLine" l JOIN "PurchaseReceipt" r ON r."id" = l."receiptId"
    WHERE l."unitCost" > 0 AND l."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(units.map(u => u.productId))])}::jsonb)) ORDER BY l."productId", l."variantId", r."receivedOn" DESC, r."createdAt" DESC, r."id"`
  return new Map(rows.map(r => [unitKey(r), r.unitCost]))
}
// What each item costs now, where that is known. Free is no price to go by.
async function itemCosts(tx: Pick<Tx, '$queryRaw'>, units: Unit[]): Promise<Map<string, number>> {
  const rows = await tx.$queryRaw<(Unit & { cost: number })[]>`SELECT u."productId", u."variantId", u.cost FROM ${UNITS} u WHERE u.cost > 0 AND u."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify([...new Set(units.map(u => u.productId))])}::jsonb))`
  return new Map(rows.map(r => [unitKey(r), r.cost]))
}
// What to suggest when an item is put on an order: the last cost paid, else the product's own, else nothing.
export async function costOf(unit: Unit): Promise<number | null> {
  return (await lastCosts(db, [unit])).get(unitKey(unit)) ?? (await itemCosts(db, [unit])).get(unitKey(unit)) ?? null
}

// The same for the page of an order, with the item's packs. Last bought in a pack it still has: that pack, at its price then.
// What the order's supplier asks goes before what was paid, and comes along (`theirs`).
export async function suggestion(unit: Unit, supplierId = ''): Promise<{ unitCost: number | null; packs: Pack[]; pack: (Pack & { cost: number }) | null; theirs?: TheirPrice[] }> {
  const [theirs, unitCost, packs, [last]] = await Promise.all([supplierId ? pricesOf(supplierId, [unit.productId]) : [], costOf(unit), db.productPack.findMany({ where: { productId: unit.productId }, select: { name: true, size: true }, orderBy: { size: 'asc' } }),
    db.purchaseReceiptLine.findMany({ where: unit, include: { orderItem: true }, orderBy: [{ receipt: { receivedOn: 'desc' } }, { receipt: { createdAt: 'desc' } }, { id: 'asc' }], take: 1 })])
  const pack = last?.packSize ? packs.find(p => p.name === last.packName && p.size === last.packSize) : undefined
  const paid = pack && last.total ? { ...pack, cost: share(last.orderItem.totalCost, pack.size, last.orderItem.quantityOrdered) } : null
  if (!supplierId) return { unitCost, packs, pack: paid }
  // The way it was bought last, if they have a price for that; else by the piece; else the smallest pack they sell.
  const single = theirPrice(theirs, unit, null), listed = [...(pack ? [pack] : []), ...(single === null ? packs : [])].flatMap(p => { const cost = theirPrice(theirs, unit, p); return cost === null ? [] : [{ ...p, cost }] })[0]
  if (listed) return { unitCost: single ?? unitCost, packs, pack: listed, theirs }
  if (single !== null) return { unitCost: single, packs, pack: null, theirs }
  return { unitCost, packs, pack: paid, theirs }
}

// One draft for each supplier of the chosen items, delivered to the usual location. Each line says how many the page
// showed as coming: if someone ordered some meanwhile, nothing is made and the person looks again.
export async function draftOrders(actorId: string, raw: unknown) {
  if (!Array.isArray(raw)) throw userError('error.invalid')
  const wanted = readLines(raw.map(x => ({ ...readItem(x), quantity: (x as { quantity?: unknown })?.quantity }))), shown = new Map(raw.map(x => [unitKey(readUnit(x)), (x as { coming?: unknown }).coming]))
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('reorder'))`
    const usual = await tx.storeLocation.findFirst({ where: { isDefault: true }, select: { id: true } }), location = await openLocation(tx, usual?.id)
    await shelves(tx, location.id, wanted)
    const coming = new Map((await tx.$queryRaw<(Unit & { n: number })[]>`SELECT * FROM ${COMING} c WHERE c."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(wanted.map(l => l.productId))}::jsonb))`).map(c => [unitKey(c), c.n]))
    if (wanted.some(l => (coming.get(unitKey(l)) ?? 0) !== shown.get(unitKey(l)))) throw userError('reorder.err.moved', 409)
    const products = new Map((await tx.product.findMany({ where: { id: { in: wanted.map(l => l.productId) } }, select: { id: true, supplier: { select: { id: true, active: true, vatBps: true } } } })).map(p => [p.id, p])), last = await lastCosts(tx, wanted), now = await itemCosts(tx, wanted), prices = await ownPrices(tx, wanted.map(l => l.productId))
    const groups = new Map<string, Line[]>()
    for (const l of wanted) { const p = products.get(l.productId)!, k = p.supplier?.active ? p.supplier.id : ''; groups.set(k, [...(groups.get(k) ?? []), { ...l, unitCost: theirPriceForOne(prices, l, l.measure ?? 'PIECE') ?? last.get(unitKey(l)) ?? now.get(unitKey(l)) ?? null }]) }
    const made: { id: string; number: string; items: number }[] = []
    for (const [supplierId, lines] of groups) {
      const totalCost = goodsTotal(lines)
      if (totalCost > MAX_TOTAL) throw userError('purchases.err.total')
      const order = await tx.purchaseOrder.create({ data: { number: await nextNumber(tx, 'purchaseOrder', 'PO'), supplierId: supplierId || null, locationId: location.id, vatBps: supplierId ? products.get(lines[0].productId)!.supplier!.vatBps : 0, totalCost, createdById: actorId } })
      await addItems(tx, order.id, lines); made.push({ id: order.id, number: order.number, items: lines.length })
    }
    return made
  }, TIMES)
}
