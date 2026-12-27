import { Prisma } from '@prisma/client'
import type { Measure } from '@/lib/measures'
import type { Pack } from '@/lib/packs'
import { db } from '@/lib/prisma'
import { UNITS, carries } from '@/lib/stock'

// Reading stock: the list of levels, and finding an item by its name or a scanned code.
export const STATES = ['ok', 'low', 'out'] as const
export type State = typeof STATES[number]
export type Level = { productId: string; variantId: string | null; name: string; size: string | null; sku: string; onHand: number; reserved: number; state: State; measure: string }

// Everything whose stock is counted and that isn't archived, and anything at all that still has some. That includes stock left on
// a product itself from before it had sizes: it shows as a line of its own, so it can be moved or taken off.
const levels = (locationId: string, q: string) => {
  const here = locationId ? Prisma.sql`AND i."locationId" = ${locationId}` : Prisma.empty
  return Prisma.sql`WITH unit AS (
      SELECT * FROM ${UNITS} u UNION ALL
      SELECT p."id", NULL, p."name", NULL, p."sku", p."barcode", false, p."serials", p."status"::text, p."costPrice", p."measure" FROM "Product" p WHERE EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p."id")
    ), level AS (
      SELECT u."productId", u."variantId", u.name, u.size, u.sku, u."measure", s."onHand", s.reserved, CASE WHEN s."onHand" - s.reserved <= 0 THEN 'out' WHEN s.low THEN 'low' ELSE 'ok' END AS state
      FROM unit u CROSS JOIN LATERAL (SELECT COALESCE(sum(i."quantity"), 0)::int AS "onHand", COALESCE(sum(i."reserved"), 0)::int AS reserved, COALESCE(bool_or(i."quantity" - i."reserved" <= i."lowStockThreshold"), false) AS low
        FROM "InventoryItem" i WHERE i."productId" = u."productId" AND i."variantId" IS NOT DISTINCT FROM u."variantId" ${here}) s
      WHERE ((u.tracked AND u.status <> 'ARCHIVED') OR s."onHand" <> 0)
        AND (${q} = '' OR strpos(lower(u.name), lower(${q})) > 0 OR strpos(lower(u.sku), lower(${q})) > 0 OR u.barcode = ${q} OR ${carries(q, Prisma.sql`u."productId"`, Prisma.sql`u."variantId"`)})
    )`
}
export async function stockLevels(input: { q: string; locationId: string; state?: State; page: number; size: number }) {
  const from = levels(input.locationId, input.q)
  const counted = await db.$queryRaw<{ state: State; n: number }[]>`${from} SELECT state, count(*)::int AS n FROM level GROUP BY state`
  const counts = Object.fromEntries(STATES.map(s => [s, counted.find(c => c.state === s)?.n ?? 0])) as Record<State, number>
  const total = input.state ? counts[input.state] : STATES.reduce((n, s) => n + counts[s], 0), pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<Level[]>`${from} SELECT * FROM level ${input.state ? Prisma.sql`WHERE state = ${input.state}` : Prisma.empty} ORDER BY lower(name), "productId", size NULLS FIRST, "variantId" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, counts, total, page, pages }
}

export type Found = { productId: string; variantId: string | null; name: string; size: string | null; sku: string; onHand: number; free: number; exact: boolean; measure: Measure; pack: Pack | null; serials?: boolean; serial?: string | null }
// A scanned barcode, a whole SKU or a serial number on a shelf finds exactly its item, and the pack the barcode is on; otherwise names and SKUs that hold the words.
export async function findItems(raw: unknown, locationId: unknown, all = false): Promise<Found[]> {
  const q = String(raw ?? '').trim().slice(0, 120), at = String(locationId ?? '')
  if (q.length < 2) return []
  const rows = await db.$queryRaw<Found[]>`SELECT u."productId", u."variantId", u.name, u.size, u.sku, u."measure", COALESCE(i."quantity", 0)::int AS "onHand", COALESCE(i."quantity" - i."reserved", 0)::int AS free, COALESCE(u.barcode = ${q} OR lower(u.sku) = lower(${q}), false) OR c."code" IS NOT NULL OR n."code" IS NOT NULL AS exact, n."code" AS serial, u.serials,
      CASE WHEN k."id" IS NOT NULL THEN jsonb_build_object('name', k."name", 'size', k."size") END AS pack
    FROM ${UNITS} u LEFT JOIN "InventoryItem" i ON i."productId" = u."productId" AND i."variantId" IS NOT DISTINCT FROM u."variantId" AND i."locationId" = ${at}
      LEFT JOIN "ProductBarcode" c ON c."code" = ${q} AND c."productId" = u."productId" AND c."variantId" IS NOT DISTINCT FROM u."variantId" LEFT JOIN "ProductPack" k ON k."productId" = c."productId" AND k."name" = c."packName"
      LEFT JOIN "SerialNumber" n ON n."code" = upper(${q}) AND n."status" = 'ON_SHELF' AND n."deliveryId" IS NULL AND n."productId" = u."productId" AND n."variantId" IS NOT DISTINCT FROM u."variantId"
    WHERE (u.tracked OR ${all}) AND u.status <> 'ARCHIVED' AND (u.barcode = ${q} OR c."code" IS NOT NULL OR n."code" IS NOT NULL OR strpos(lower(u.sku), lower(${q})) > 0 OR strpos(lower(u.name), lower(${q})) > 0)
    ORDER BY exact DESC, lower(u.name), u.size NULLS FIRST LIMIT 25`
  return rows[0]?.exact ? rows.filter(r => r.exact) : rows
}
