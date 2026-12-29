import type { Prisma } from '@prisma/client'
import { IN_STORE_MAX, IN_STORE_PREFIX, inStoreCode, inStoreNumber, isInStoreCode } from '@/lib/barcode-codes'
import type { ProductInput } from '@/lib/product-input'
import { userError } from '@/lib/user-error'
import { freeSku } from '@/lib/variant-plan'

// The next free numbers, looked for among every code there is. Only under lockCodes (lib/products.ts), so nobody takes one meanwhile.
type Tx = Prisma.TransactionClient
export async function nextBarcodes(tx: Tx, count: number): Promise<string[]> {
  // Also codes someone typed in as a SKU.
  const used = await tx.$queryRaw<{ code: string }[]>`SELECT code FROM (SELECT "barcode" AS code FROM "Product" UNION SELECT "sku" FROM "Product" UNION SELECT "barcode" FROM "ProductVariant" UNION SELECT "sku" FROM "ProductVariant" UNION SELECT "code" FROM "ProductBarcode") c WHERE code LIKE ${`${IN_STORE_PREFIX}%`} AND length(code) = 13`
  const last = used.reduce((top, { code }) => (isInStoreCode(code) ? Math.max(top, inStoreNumber(code)) : top), 0)
  if (last + count > IN_STORE_MAX) throw userError('labels.err.full', 409)
  return Array.from({ length: count }, (_, i) => inStoreCode(last + 1 + i))
}
// 100001, 100002, … up to 199999.
export async function nextSku(tx: Tx): Promise<string> {
  const [{ last }] = await tx.$queryRaw<{ last: number }[]>`SELECT COALESCE(max(code::int), 100000) AS last FROM (SELECT "sku" AS code FROM "Product" UNION SELECT "barcode" FROM "Product" UNION SELECT "sku" FROM "ProductVariant" UNION SELECT "barcode" FROM "ProductVariant" UNION SELECT "code" FROM "ProductBarcode") c WHERE code ~ '^1[0-9]{5}$'`
  if (last >= 199_999) throw userError('products.err.sku')
  return String(last + 1)
}
// Fills in what the page left for Erpello: the SKU, those of its sizes, and a barcode for each item without one.
export async function fillCodes(tx: Tx, p: ProductInput, withBarcodes: boolean): Promise<ProductInput> {
  const sku = p.sku || await nextSku(tx), used = new Set([sku, p.barcode, ...p.variants.flatMap(v => [v.sku, v.barcode, ...v.codes.map(c => c.code)]), ...p.codes.map(c => c.code)].flatMap(c => (c ? [c.toLowerCase()] : [])))
  let variants = p.variants.map(v => {
    if (v.sku) return v
    const own = v.suffix ? `${sku}-${v.suffix}` : '', free = own && !used.has(own.toLowerCase()) ? own : freeSku(sku, used)
    used.add(free.toLowerCase()); return { ...v, sku: free }
  })
  let barcode = p.barcode
  if (withBarcodes) {
    const codes = await nextBarcodes(tx, variants.length ? variants.filter(v => !v.barcode).length : barcode ? 0 : 1); let n = 0
    if (variants.length) variants = variants.map(v => (v.barcode ? v : { ...v, barcode: codes[n++] })); else barcode ??= codes[0]
  }
  return { ...p, sku, barcode, variants }
}
