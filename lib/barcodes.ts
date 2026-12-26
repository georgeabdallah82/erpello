import { Prisma } from '@prisma/client'
import { IN_STORE_MAX, IN_STORE_PREFIX, inStoreCode, inStoreNumber, isInStoreCode } from '@/lib/barcode-codes'
import { holdProducts } from '@/lib/costs'
import { db } from '@/lib/prisma'
import { lockCodes } from '@/lib/products'
import { TIMES, UNITS, readUnit, unitKey, type Unit } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Labels to print, and the company's own barcodes for what has none on the box: EAN-13 numbers from the range kept for
// use inside one shop (2000000000015, 2000000000022, ...). A code that is there already is never changed.
export const MAX_ITEMS = 2000
export type LabelItem = Unit & { name: string; size: string | null; code: string; hasBarcode: boolean; price: number; onHand: number; measure: string }

// Which items: products by id, one item, everything in stock in a location, or everything without a barcode.
export type LabelQuery = { products?: string[]; item?: Unit; locationId?: string; missing?: boolean }
export async function labelItems(query: LabelQuery): Promise<{ items: LabelItem[]; more: boolean }> {
  const at = query.locationId ?? ''
  const which = query.products ? Prisma.sql`u."productId" IN (SELECT jsonb_array_elements_text(${JSON.stringify(query.products)}::jsonb))`
    : query.item ? Prisma.sql`u."productId" = ${query.item.productId} AND u."variantId" IS NOT DISTINCT FROM ${query.item.variantId}`
      : query.missing ? Prisma.sql`u.status <> 'ARCHIVED' AND u.barcode IS NULL` : Prisma.sql`s.n > 0`
  const rows = await db.$queryRaw<LabelItem[]>`SELECT u."productId", u."variantId", u."measure", u.name, u.size, COALESCE(u.barcode, u.sku) AS code, u.barcode IS NOT NULL AS "hasBarcode", COALESCE(v."price", p."basePrice") AS price, s.n AS "onHand"
    FROM ${UNITS} u JOIN "Product" p ON p."id" = u."productId" LEFT JOIN "ProductVariant" v ON v."id" = u."variantId"
    CROSS JOIN LATERAL (SELECT COALESCE(sum(i."quantity"), 0)::int AS n FROM "InventoryItem" i WHERE i."productId" = u."productId" AND i."variantId" IS NOT DISTINCT FROM u."variantId" AND (${at} = '' OR i."locationId" = ${at})) s
    WHERE ${which} ORDER BY lower(u.name), u."productId", u.size NULLS FIRST, u."variantId" LIMIT ${MAX_ITEMS + 1}`
  return { items: rows.slice(0, MAX_ITEMS), more: rows.length > MAX_ITEMS }
}

export async function giveBarcodes(raw: unknown): Promise<(Unit & { code: string })[]> {
  const units = [...new Map((Array.isArray(raw) ? raw : []).map(readUnit).map(u => [unitKey(u), u])).values()]
  if (!units.length) throw userError('labels.err.none')
  if (units.length > MAX_ITEMS) throw userError('labels.err.tooMany', 400, undefined, { max: MAX_ITEMS })
  return db.$transaction(async tx => {
    // One save of codes at a time, so nobody else takes the next number meanwhile.
    await lockCodes(tx); await holdProducts(tx, units.map(u => u.productId))
    const open = await tx.$queryRaw<Unit[]>`SELECT u."productId", u."variantId" FROM ${UNITS} u JOIN jsonb_to_recordset(${JSON.stringify(units)}::jsonb) AS w("productId" text, "variantId" text)
      ON u."productId" = w."productId" AND u."variantId" IS NOT DISTINCT FROM w."variantId" WHERE u.barcode IS NULL ORDER BY lower(u.name), u."productId", u.size, u."variantId"`
    // Also codes someone typed in as a SKU.
    const used = await tx.$queryRaw<{ code: string }[]>`SELECT code FROM (SELECT "barcode" AS code FROM "Product" UNION SELECT "sku" FROM "Product" UNION SELECT "barcode" FROM "ProductVariant" UNION SELECT "sku" FROM "ProductVariant" UNION SELECT "code" FROM "ProductBarcode") c WHERE code LIKE ${`${IN_STORE_PREFIX}%`} AND length(code) = 13`
    let next = used.reduce((top, { code }) => (isInStoreCode(code) ? Math.max(top, inStoreNumber(code)) : top), 0)
    if (next + open.length > IN_STORE_MAX) throw userError('labels.err.full', 409)
    const given = open.map(u => ({ ...u, code: inStoreCode(++next) })), rows = JSON.stringify(given)
    await tx.$executeRaw`UPDATE "ProductVariant" v SET "barcode" = w.code FROM jsonb_to_recordset(${rows}::jsonb) AS w("variantId" text, code text) WHERE v."id" = w."variantId"`
    // The product's own time too: a page of it opened before this can't save over the new code.
    await tx.$executeRaw`UPDATE "Product" p SET "barcode" = COALESCE(w.code, p."barcode"), "updatedAt" = now() FROM (SELECT "productId", max(code) FILTER (WHERE "variantId" IS NULL) AS code FROM jsonb_to_recordset(${rows}::jsonb) AS x("productId" text, "variantId" text, code text) GROUP BY 1) w WHERE p."id" = w."productId"`
    return given
  }, TIMES)
}
