import { Prisma } from '@prisma/client'

// Where a product, or one of its sizes and colours, leaves a trace. Most of these tables name the product without a
// database link, so nothing else would stop a delete from leaving a bill or an order pointing at nothing. Anything
// used is archived, never deleted. tests/db/products.dbtest.ts fails when a new table names a product and is in
// neither list.
export const PRODUCT_HISTORY = ['CreditNoteLine', 'CustomerInvoiceLine', 'CustomerQuoteLine', 'DraftOrderItem', 'FulfillmentLine', 'InventoryTransferItem', 'OrderEditItem', 'OrderItem', 'PosVoid', 'PurchaseOrderItem', 'PurchaseReceiptLine', 'RepeatInvoiceLine', 'ReturnItem', 'SalesOrderLine', 'SerialNumber', 'StockBatch', 'SupplierBillLine', 'SupplierReturnLine'] as const
export const VARIANT_HISTORY = ['CreditNoteLine', 'CustomerInvoiceLine', 'DraftOrderItem', 'FulfillmentLine', 'InventoryTransferItem', 'OrderEditItem', 'OrderItem', 'PosVoid', 'PurchaseOrderItem', 'PurchaseReceiptLine', 'ReturnItem', 'SalesOrderLine', 'SerialNumber', 'StockBatch', 'SupplierBillLine', 'SupplierReturnLine'] as const
// Part of the product itself (they go with it), or a log that keeps its own copy.
export const PRODUCT_OWN = ['CollectionProduct', 'InventoryItem', 'PriceListItem', 'PromotionItem', 'ProductBarcode', 'ProductCostChange', 'ProductImage', 'ProductPack', 'ProductPriceChange', 'ProductTag', 'ProductVariant', 'SupplierPrice', 'TillTile'] as const

type Tx = Pick<Prisma.TransactionClient, '$queryRaw'>
async function used(tx: Tx, column: 'productId' | 'variantId', tables: readonly string[], ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const col = Prisma.raw(`"${column}"`), wanted = Prisma.join(ids)
  const parts = tables.map(t => Prisma.sql`SELECT ${col} AS id FROM ${Prisma.raw(`"${t}"`)} WHERE ${col} IN (${wanted})`)
  // Stock on the shelf, stock held for an order, any movement ever, or a count in a stock take.
  parts.push(Prisma.sql`SELECT i.${col} AS id FROM "InventoryItem" i WHERE i.${col} IN (${wanted}) AND (i."quantity" <> 0 OR i."reserved" <> 0 OR EXISTS (SELECT 1 FROM "InventoryMovement" m WHERE m."inventoryId" = i."id") OR EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."inventoryId" = i."id"))`)
  const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.join(parts, ' UNION '))
  return new Set(rows.map(r => r.id))
}
export const usedProducts = (tx: Tx, ids: string[]) => used(tx, 'productId', PRODUCT_HISTORY, ids)
export const usedVariants = (tx: Tx, ids: string[]) => used(tx, 'variantId', VARIANT_HISTORY, ids)
