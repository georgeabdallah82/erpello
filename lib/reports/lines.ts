import { Prisma } from '@prisma/client'
import type { Range } from '@/lib/date-range'

// Everything sold and taken back, the one source of every report about sales: till sales, what came back to the till, invoices and
// credit notes, each on its own day. Amounts are without VAT, less what came back, and what the goods cost is what the books took
// off the stock for them, so a report and the books agree. A voided invoice counts for nothing. A debit note is money, with no goods.
// One row for each item of each document. `n`, `net`, `vat` and `cost` are below zero for what came back.
const each = (ranges: Range[], day: Prisma.Sql) => Prisma.sql`(${Prisma.join(ranges.map(r => Prisma.sql`${day} BETWEEN ${r.from}::date AND ${r.to}::date`), ' OR ')})`
export function LINES(ranges: Range[], zone: string) {
  const here = (c: Prisma.Sql) => Prisma.sql`((${c} AT TIME ZONE 'UTC') AT TIME ZONE ${zone})::date`, sold = here(Prisma.sql`o."createdAt"`), back = here(Prisma.sql`r."createdAt"`)
  return Prisma.sql`(SELECT d.*, CASE WHEN d."productId" IS NULL THEN 0 ELSE -COALESCE(m.value, 0) END AS cost,
      d."productId" IS NOT NULL AND d.n > 0 AND (m.value IS NULL OR m.unknown) AS "noCost" FROM (
    SELECT 'till' AS src, 'sale:' || o."id" AS ref, o."id" AS doc, o."orderNumber" AS number, ${sold} AS day, o."userId" AS customer, o."locationId" AS place, x."salespersonId" AS seller, i."productId", i."variantId", i."measure", CASE WHEN i."productId" IS NULL THEN i."name" END AS words,
      sum(i."quantity")::bigint AS n, sum(i."totalPrice" - CASE WHEN o."vatIncluded" THEN i."vatAmount" ELSE 0 END)::bigint AS net, sum(i."vatAmount")::bigint AS vat
      FROM "Order" o JOIN "OrderItem" i ON i."orderId" = o."id" LEFT JOIN "SalesCredit" x ON x."orderId" = o."id" WHERE o."channel" = 'pos' AND ${each(ranges, sold)} GROUP BY o."id", x."salespersonId", i."productId", i."variantId", i."measure", words
    UNION ALL SELECT 'tillBack', 'salereturn:' || r."id", o."id", COALESCE(r."number", o."orderNumber"), ${back}, o."userId", o."locationId", x."salespersonId", i."productId", i."variantId", s."measure", CASE WHEN i."productId" IS NULL THEN s."name" END,
      -sum(i."quantity")::bigint, -sum(i."total" - CASE WHEN o."vatIncluded" THEN i."vatAmount" ELSE 0 END)::bigint, -sum(i."vatAmount")::bigint
      FROM "ReturnRequest" r JOIN "Order" o ON o."id" = r."orderId" JOIN "ReturnItem" i ON i."returnRequestId" = r."id" JOIN "OrderItem" s ON s."id" = i."orderItemId" LEFT JOIN "SalesCredit" x ON x."orderId" = o."id" WHERE r."posShiftId" IS NOT NULL AND ${each(ranges, back)} GROUP BY r."id", o."id", x."salespersonId", i."productId", i."variantId", s."measure", 12
    UNION ALL SELECT 'invoice', 'invoice:' || v."id", v."id", v."number", v."issuedOn"::date, v."userId", v."locationId", x."salespersonId", i."productId", i."variantId", i."measure", CASE WHEN i."productId" IS NULL THEN i."description" END,
      sum(CASE WHEN v."kind" = 'DEBIT_NOTE' THEN 0 ELSE i."quantity" END)::bigint, sum(i."total" - CASE WHEN v."vatIncluded" THEN i."vatAmount" ELSE 0 END)::bigint, sum(i."vatAmount")::bigint
      FROM "CustomerInvoice" v JOIN "CustomerInvoiceLine" i ON i."invoiceId" = v."id" LEFT JOIN "SalesCredit" x ON x."invoiceId" = v."id" WHERE v."voidedAt" IS NULL AND ${each(ranges, Prisma.sql`v."issuedOn"::date`)} GROUP BY v."id", x."salespersonId", i."productId", i."variantId", i."measure", 12
    UNION ALL SELECT 'credit', 'creditnote:' || c."id", c."id", c."number", c."issuedOn"::date, v."userId", v."locationId", x."salespersonId", i."productId", i."variantId", i."measure", CASE WHEN i."productId" IS NULL THEN i."description" END,
      -sum(CASE WHEN v."kind" = 'DEBIT_NOTE' THEN 0 ELSE i."quantity" END)::bigint, -sum(i."total" - CASE WHEN v."vatIncluded" THEN i."vatAmount" ELSE 0 END)::bigint, -sum(i."vatAmount")::bigint
      FROM "CreditNote" c JOIN "CustomerInvoice" v ON v."id" = c."invoiceId" JOIN "CreditNoteLine" i ON i."creditNoteId" = c."id" LEFT JOIN "SalesCredit" x ON x."invoiceId" = v."id" WHERE v."voidedAt" IS NULL AND ${each(ranges, Prisma.sql`c."issuedOn"::date`)} GROUP BY c."id", v."id", x."salespersonId", i."productId", i."variantId", i."measure", 12) d
    LEFT JOIN LATERAL (SELECT sum(COALESCE(q."value", q."quantity"::bigint * q."unitCost"))::bigint AS value, bool_or(q."value" IS NULL AND q."unitCost" IS NULL) AS unknown FROM "InventoryMovement" q JOIN "InventoryItem" h ON h."id" = q."inventoryId" WHERE q."referenceId" = d.ref AND h."productId" = d."productId" AND h."variantId" IS NOT DISTINCT FROM d."variantId") m ON true)`
}
