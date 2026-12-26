import type { MessageKey } from '@/lib/i18n'
import { ar } from '@/lib/i18n/ar'
import { en } from '@/lib/i18n/en'
import { MAX_CENTS } from '@/lib/money'
import { fold, parseMoney, type Problem } from '@/lib/product-sheet'
import type { Tx } from '@/lib/stock'
import type { Table } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

// A list of prices uploaded from a spreadsheet: a supplier's (lib/supplier-prices.ts) or one for customers (lib/price-lists.ts).
// Its columns are named in either language.
export type SheetProblem = Problem & { line: number }
export const columnAt = (table: Table, key: MessageKey) => table.headers.findIndex(h => fold(h) === fold(en[key]) || fold(h) === fold(ar[key]))
export const cellOf = (cells: string[], i: number) => (i < 0 ? '' : (cells[i] ?? '').trim())
type Line = { line: number; by: number; find: string; theirs: string; pack: string; price: string }
type Item = { code: string; kind: number; productId: string; variantId: string | null; packName: string | null }
export type SheetPrice = { productId: string; variantId: string | null; packName: string | null; packSize: number | null; price: number; theirs: string; item: string }

// Rows without a price are left out.
export function readPriceTable(table: Table, names: { price: MessageKey; pack: MessageKey; theirs?: MessageKey; columnsError: MessageKey }, max: number): Line[] {
  const sku = columnAt(table, 'products.sku'), barcode = columnAt(table, 'products.barcode'), code = names.theirs ? columnAt(table, names.theirs) : -1, pack = columnAt(table, names.pack), price = columnAt(table, names.price), by = [sku, barcode, code]
  if (by.every(i => i < 0) || price < 0) throw userError(names.columnsError)
  const rows = table.rows.map(r => { const n = by.findIndex(i => cellOf(r.cells, i)); return { line: r.line, by: n, find: n < 0 ? '' : cellOf(r.cells, by[n]), theirs: cellOf(r.cells, code), pack: cellOf(r.cells, pack), price: cellOf(r.cells, price) } }).filter(r => r.price)
  if (!rows.length) throw userError('asks.err.noPrices')
  if (rows.length > max) throw userError('asks.err.tooMany', 400, undefined, { max })
  return rows
}
// Which item and pack each row is. The caller saves only when there are no problems: one wrong row stops the whole file.
export async function matchPrices(tx: Tx, lines: Line[], says: { noItem: MessageKey; whichPack: MessageKey }, supplierId = ''): Promise<{ rows: SheetPrice[]; problems: SheetProblem[] }> {
  const wanted = JSON.stringify([...new Set(lines.map(r => r.find.toLowerCase()))])
  const items = await tx.$queryRaw<Item[]>`SELECT * FROM (
      SELECT lower("sku") AS code, 0 AS kind, "id" AS "productId", NULL AS "variantId", NULL AS "packName" FROM "Product" UNION ALL SELECT lower("sku"), 0, "productId", "id", NULL FROM "ProductVariant"
      UNION ALL SELECT lower("barcode"), 1, "id", NULL, NULL FROM "Product" UNION ALL SELECT lower("barcode"), 1, "productId", "id", NULL FROM "ProductVariant" UNION ALL SELECT lower("code"), 1, "productId", "variantId", "packName" FROM "ProductBarcode"
      UNION ALL SELECT lower("supplierCode"), 2, "productId", "variantId", "packName" FROM "SupplierPrice" WHERE "supplierId" = ${supplierId}) x WHERE x.code IN (SELECT jsonb_array_elements_text(${wanted}::jsonb))`
  const byCode = new Map<string, Item[]>()
  for (const i of items) byCode.set(`${i.kind}:${i.code}`, [...(byCode.get(`${i.kind}:${i.code}`) ?? []), i])
  const packs = await tx.productPack.findMany({ where: { productId: { in: [...new Set(items.map(i => i.productId))] } } }), problems: SheetProblem[] = [], next = new Map<string, SheetPrice>()
  for (const r of lines) {
    const bad = (key: MessageKey, vars?: Problem['vars']) => { problems.push({ line: r.line, key, vars }) }, code = r.find
    if (r.by < 0) { bad(says.noItem); continue }
    const found = byCode.get(`${r.by}:${code.toLowerCase()}`) ?? [], units = new Set(found.map(f => `${f.productId}:${f.variantId ?? ''}`)), cents = parseMoney(r.price)
    if (!found.length) { bad('asks.err.item', { code }); continue }
    // A supplier's code can stand for a box and for a piece of the same item, but not for two items.
    if (units.size > 1) { bad('asks.err.codeTwo', { code }); continue }
    if (cents === null || cents < 1 || cents > MAX_CENTS) { bad('asks.err.amount', { value: r.price.slice(0, 40) }); continue }
    const [f] = found, one = fold(r.pack), single = !one || (['packs.piece', 'measure.KG', 'measure.L', 'measure.M'] as const).some(k => one === fold(en[k]) || one === fold(ar[k]))
    // The code of a box, without saying a pack, means the box.
    if (!one && found.length > 1) { bad(says.whichPack, { code }); continue }
    const named = one ? (single ? null : r.pack) : f.packName, own = named === null ? null : packs.find(p => p.productId === f.productId && fold(p.name) === fold(named))
    if (own === undefined) { bad('asks.err.pack', { name: named!, code }); continue }
    const key = `${f.productId}:${f.variantId ?? ''}:${own?.name ?? ''}`
    if (next.has(key)) bad('asks.err.twice', { code })
    else next.set(key, { productId: f.productId, variantId: f.variantId, packName: own?.name ?? null, packSize: own?.size ?? null, price: cents, theirs: r.theirs, item: code })
  }
  return { rows: [...next.values()], problems }
}
