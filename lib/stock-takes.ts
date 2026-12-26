import { Prisma } from '@prisma/client'
import type { MessageKey, Translate } from '@/lib/i18n'
import { ar } from '@/lib/i18n/ar'
import { en } from '@/lib/i18n/en'
import { COST } from '@/lib/costs'
import { inUnits, scaleOf, type Measure } from '@/lib/measures'
import { db } from '@/lib/prisma'
import { fold, type Problem } from '@/lib/product-sheet'
import { TIMES, UNITS, lockShelves, mostOf, moveStock, nextNumber, openLocation, readQuantity, shelves, unitKey, type Tx, type Unit } from '@/lib/stock'
import type { Table } from '@/lib/table-file'
import { userError } from '@/lib/user-error'
import { buildXlsx, type Cell } from '@/lib/xlsx'

// Counting one location. Each count keeps what the system showed at that moment, and posting adds only the difference
// found to the stock as it is by then, so a sale in between doesn't show up as missing stock.
export const MAX_COUNTS = 5_000
// Arabic digits, as escapes: see scripts/check-worker-charset.mjs.
const ARABIC_DIGITS = new RegExp('[\\u0660-\\u0669]', 'g')
const MAX_VALUE = 2_147_483_647 // cents: the largest whole number its column holds

async function openTake(tx: Tx, id: string) {
  const [take] = await tx.$queryRaw<{ id: string; number: string; status: string; opening: boolean; locationId: string }[]>`SELECT "id", "number", "status", "opening", "locationId" FROM "StockTake" WHERE "id" = ${id} FOR UPDATE`
  if (!take) throw userError('takes.err.gone', 404)
  if (take.status !== 'OPEN') throw userError('takes.err.closed', 409, undefined, { number: take.number })
  return take
}

export const startTake = (actorId: string, input: { locationId?: unknown; note?: unknown; opening?: unknown }) => db.$transaction(async tx => {
  const location = await openLocation(tx, input.locationId), opening = input.opening === true
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`stock-take:${location.id}`}))`
  const open = await tx.stockTake.findFirst({ where: { locationId: location.id, status: 'OPEN' }, select: { number: true } })
  if (open) throw userError('takes.err.open', 409, undefined, open)
  // Opening stock is what was there before Erpello, so nothing can have moved yet.
  if (opening && await tx.inventoryMovement.findFirst({ where: { inventory: { locationId: location.id } }, select: { id: true } })) throw userError('takes.err.opening', 409, undefined, { name: location.name })
  return tx.stockTake.create({ data: { number: await nextNumber(tx, 'stockTake', 'ST'), locationId: location.id, opening, note: String(input.note ?? '').trim().slice(0, 200) || null, createdById: actorId } })
}, TIMES)

// Counting the same item again replaces its count.
async function saveCounts(tx: Tx, actorId: string, take: { id: string; locationId: string }, counts: (Unit & { counted: number; measure?: Measure })[]) {
  const shelf = await shelves(tx, take.locationId, counts), now = await lockShelves(tx, [...shelf.values()])
  const lines = counts.map(c => { const inventoryId = shelf.get(unitKey(c))!; return { id: crypto.randomUUID(), inventoryId, expected: now.get(inventoryId)!.quantity, counted: c.counted } })
  await tx.$executeRaw`INSERT INTO "StockTakeLine" ("id", "takeId", "inventoryId", "expected", "counted", "countedById")
    SELECT w.id, ${take.id}, w."inventoryId", w.expected, w.counted, ${actorId} FROM jsonb_to_recordset(${JSON.stringify(lines)}::jsonb) AS w(id text, "inventoryId" text, expected int, counted int)
    ON CONFLICT ("takeId", "inventoryId") DO UPDATE SET "expected" = EXCLUDED."expected", "counted" = EXCLUDED."counted", "countedById" = EXCLUDED."countedById", "countedAt" = now()`
  return lines
}
export async function countItem(actorId: string, id: string, unit: Unit & { measure?: Measure }, raw: unknown) {
  const counted = readQuantity(raw, 0, unit.measure)
  return db.$transaction(async tx => (await saveCounts(tx, actorId, await openTake(tx, id), [{ ...unit, counted }]))[0], TIMES)
}
export const removeCount = (id: string, lineId: string) => db.$transaction(async tx => {
  const take = await openTake(tx, id)
  const { count } = await tx.stockTakeLine.deleteMany({ where: { id: lineId, takeId: take.id } })
  if (!count) throw userError('takes.err.line', 404)
}, TIMES)

export const cancelTake = (id: string) => db.$transaction(async tx => {
  const take = await openTake(tx, id)
  await tx.stockTake.update({ where: { id: take.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } })
  return take
}, TIMES)

// All or nothing: refused as a whole when an item would end below what is promised to customers.
export const postTake = (actorId: string, id: string) => db.$transaction(async tx => {
  const take = await openTake(tx, id)
  await openLocation(tx, take.locationId)
  const lines = await tx.stockTakeLine.findMany({ where: { takeId: take.id } })
  if (!lines.length) throw userError('takes.err.empty')
  const referenceId = `${take.opening ? 'opening' : 'stocktake'}:${take.id}`
  await moveStock(tx, { type: 'ADJUSTMENT', reason: null, referenceId, actorId, costed: true }, lines.map(l => ({ inventoryId: l.inventoryId, delta: l.counted - l.expected })))
  // What each costs today stays with the count.
  await tx.$executeRaw`UPDATE "StockTakeLine" l SET "unitCost" = ${COST} FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId" WHERE l."takeId" = ${take.id} AND i."id" = l."inventoryId"`
  const totals = await takeTotals(tx, take.id)
  if (Math.max(totals.gain, totals.loss) > MAX_VALUE) throw userError('takes.err.value')
  await tx.stockTake.update({ where: { id: take.id }, data: { status: 'POSTED', postedAt: new Date(), postedById: actorId, valueGain: totals.gain, valueLoss: totals.loss } })
  return { take, totals }
}, TIMES)

// ---- Reading ----
export type Totals = { lines: number; changed: number; up: number; down: number; gain: number; loss: number; noCost: number }
// A posted take keeps the costs of that day; an open one shows today's.
export async function takeTotals(tx: Pick<Tx, '$queryRaw'>, id: string): Promise<Totals> {
  const [row] = await tx.$queryRaw<Totals[]>`SELECT count(*)::int AS lines, count(*) FILTER (WHERE d <> 0)::int AS changed, COALESCE(sum(d) FILTER (WHERE d > 0 AND measure = 'PIECE'), 0)::float8 AS up, COALESCE(-sum(d) FILTER (WHERE d < 0 AND measure = 'PIECE'), 0)::float8 AS down,
      COALESCE(sum(value) FILTER (WHERE d > 0), 0)::float8 AS gain, COALESCE(-sum(value) FILTER (WHERE d < 0), 0)::float8 AS loss, count(*) FILTER (WHERE d <> 0 AND cost IS NULL)::int AS "noCost"
    FROM (SELECT y.*, COALESCE(y.booked, stock_worth(y.d, y.cost, y.measure)) AS value FROM (SELECT (l."counted" - l."expected")::bigint AS d, COALESCE(p."measure", 'PIECE') AS measure,
      (SELECT m."value" FROM "InventoryMovement" m WHERE m."inventoryId" = l."inventoryId" AND m."referenceId" = CASE WHEN t."opening" THEN 'opening:' ELSE 'stocktake:' END || t."id") AS booked, CASE WHEN t."status" = 'POSTED' THEN l."unitCost" ELSE ${COST} END AS cost FROM "StockTakeLine" l JOIN "StockTake" t ON t."id" = l."takeId"
      LEFT JOIN "InventoryItem" i ON i."id" = l."inventoryId" LEFT JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId" WHERE l."takeId" = ${id}) y) x`
  return row
}
// `up` and `down` above are pieces. The same for weighed goods, which don't add up with them.
export const takeWeighed = (id: string) => db.$queryRaw<{ measure: string; up: number; down: number }[]>`SELECT p."measure", COALESCE(sum(l."counted" - l."expected") FILTER (WHERE l."counted" > l."expected"), 0)::float8 AS up, COALESCE(sum(l."expected" - l."counted") FILTER (WHERE l."counted" < l."expected"), 0)::float8 AS down
  FROM "StockTakeLine" l JOIN "InventoryItem" i ON i."id" = l."inventoryId" JOIN "Product" p ON p."id" = i."productId" WHERE l."takeId" = ${id} AND p."measure" <> 'PIECE' GROUP BY 1 ORDER BY 1`
export type TakeLine = { id: string; productId: string; variantId: string | null; name: string; size: string | null; sku: string; expected: number; counted: number; countedAt: Date; by: string | null; measure: string }
export const takeLines = (id: string, onlyChanged: boolean, page: number, size: number) => db.$queryRaw<TakeLine[]>`SELECT l."id", i."productId", i."variantId", p."name", p."measure", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, l."expected", l."counted", l."countedAt", w."name" AS by
  FROM "StockTakeLine" l JOIN "InventoryItem" i ON i."id" = l."inventoryId" JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId" LEFT JOIN "User" w ON w."id" = l."countedById"
  WHERE l."takeId" = ${id} ${onlyChanged ? Prisma.sql`AND l."counted" <> l."expected"` : Prisma.empty} ORDER BY l."countedAt" DESC, l."id" LIMIT ${size} OFFSET ${(page - 1) * size}`
// Items with stock here that nobody counted. They keep their number.
export async function notCounted(take: { id: string; locationId: string }) {
  const rows = await db.$queryRaw<{ name: string; size: string | null; quantity: number; measure: string; total: number }[]>`SELECT p."measure", p."name", v."name" AS size, i."quantity", count(*) OVER ()::int AS total FROM "InventoryItem" i JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
    WHERE i."locationId" = ${take.locationId} AND i."quantity" <> 0 AND NOT EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."takeId" = ${take.id} AND l."inventoryId" = i."id") ORDER BY lower(p."name"), v."name" LIMIT 20`
  return { total: rows[0]?.total ?? 0, rows }
}

// ---- With a spreadsheet: a sheet to fill in, and reading it back ----
const COLUMNS: MessageKey[] = ['products.sku', 'products.barcode', 'products.product', 'stock.size', 'stock.onHand', 'measure.unit', 'takes.counted']
export async function countSheet(take: { number: string; locationId: string }, t: Translate) {
  const rows = await db.$queryRaw<{ sku: string; barcode: string | null; name: string; size: string | null; quantity: number; measure: string }[]>`SELECT u."measure", u.sku, u.barcode, u.name, u.size, COALESCE(i."quantity", 0)::int AS quantity FROM ${UNITS} u
    LEFT JOIN "InventoryItem" i ON i."productId" = u."productId" AND i."variantId" IS NOT DISTINCT FROM u."variantId" AND i."locationId" = ${take.locationId}
    WHERE u.tracked AND (u.status <> 'ARCHIVED' OR i."quantity" <> 0) ORDER BY lower(u.name), u.size NULLS FIRST LIMIT ${MAX_COUNTS + 1}`
  if (!rows.length) throw userError('takes.err.nothing')
  if (rows.length > MAX_COUNTS) throw userError('takes.err.sheetRows', 400, undefined, { max: MAX_COUNTS })
  return buildXlsx([{ name: take.number, rows: [COLUMNS.map(c => t(c)), ...rows.map((r): Cell[] => [r.sku, r.barcode, r.name, r.size, inUnits(r.quantity, r.measure), scaleOf(r.measure) === 1 ? null : t(`measure.${r.measure as 'KG'}`), null])], widths: [18, 18, 36, 18, 12, 12, 12], textColumns: [0, 1] }])
}

export type SheetProblem = Problem & { line: number }
// Rows with an empty count are left out. One wrong row stops the whole file, and each is named.
export async function importCounts(actorId: string, id: string, table: Table): Promise<{ saved: number; problems: SheetProblem[] }> {
  const at = (...keys: MessageKey[]) => table.headers.findIndex(h => keys.some(k => fold(h) === fold(en[k]) || fold(h) === fold(ar[k])))
  const sku = at('products.sku'), barcode = at('products.barcode'), counted = at('takes.counted')
  if ((sku < 0 && barcode < 0) || counted < 0) throw userError('takes.err.columns')
  const rows = table.rows.map(r => ({ line: r.line, code: (sku >= 0 && r.cells[sku]) || (barcode >= 0 && r.cells[barcode]) || '', text: r.cells[counted] ?? '' })).filter(r => r.text !== '')
  if (!rows.length) throw userError('takes.err.noCounts')
  if (rows.length > MAX_COUNTS) throw userError('takes.err.sheetRows', 400, undefined, { max: MAX_COUNTS })
  const wanted = JSON.stringify([...new Set(rows.map(r => r.code.toLowerCase()))])
  const found = await db.$queryRaw<(Unit & { sku: string; barcode: string | null; tracked: boolean; measure: string })[]>`SELECT u."measure", u."productId", u."variantId", u.sku, u.barcode, u.tracked FROM ${UNITS} u WHERE lower(u.sku) IN (SELECT jsonb_array_elements_text(${wanted}::jsonb)) OR lower(u.barcode) IN (SELECT jsonb_array_elements_text(${wanted}::jsonb))`
  const more = await db.$queryRaw<(Unit & { code: string; packName: string | null; tracked: boolean; measure: string })[]>`SELECT u."measure", u."productId", u."variantId", u.tracked, c."code", c."packName" FROM "ProductBarcode" c JOIN ${UNITS} u ON u."productId" = c."productId" AND u."variantId" IS NOT DISTINCT FROM c."variantId" WHERE lower(c."code") IN (SELECT jsonb_array_elements_text(${wanted}::jsonb))`
  const byCode = new Map<string, Unit & { tracked: boolean; measure: string; packName?: string | null }>([...more.map(u => [u.code.toLowerCase(), u] as const), ...found.flatMap(u => [u.barcode, u.sku].filter((c): c is string => !!c).map(c => [c.toLowerCase(), u] as const))])
  const problems: SheetProblem[] = [], counts = new Map<string, Unit & { counted: number }>()
  for (const { line, code, text } of rows) {
    const unit = byCode.get(code.toLowerCase()), digits = text.replace(ARABIC_DIGITS, d => String(d.charCodeAt(0) - 0x660)), typed = /^\d{1,8}(\.\d{1,17})?$/.test(digits) ? Number(digits) * scaleOf(unit?.measure) : NaN
    // Excel can leave a hair too much: 1.1 as 1.1000000000000001. A real fourth digit is refused.
    const n = Math.abs(typed - Math.round(typed)) < 1e-6 ? Math.round(typed) : NaN
    if (!unit) problems.push(code ? { line, key: 'takes.err.code', vars: { code } } : { line, key: 'import.err.sku' })
    // Three boxes, or three pieces? Nobody can tell from a file.
    else if (unit.packName) problems.push({ line, key: 'takes.err.pack', vars: { code, name: unit.packName } })
    else if (!unit.tracked) problems.push({ line, key: 'takes.err.untracked', vars: { code } })
    else if (!(n <= mostOf(unit.measure))) problems.push({ line, key: scaleOf(unit.measure) === 1 ? 'takes.err.number' : 'measure.err.amount', vars: { value: text.slice(0, 40) } })
    else if (counts.has(unitKey(unit))) problems.push({ line, key: 'takes.err.twice', vars: { code } })
    else counts.set(unitKey(unit), { productId: unit.productId, variantId: unit.variantId, counted: n })
  }
  if (problems.length) return { saved: 0, problems }
  await db.$transaction(async tx => { await saveCounts(tx, actorId, await openTake(tx, id), [...counts.values()]) }, TIMES)
  return { saved: counts.size, problems }
}
