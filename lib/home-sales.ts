import { companyToday } from '@/lib/batches'
import { addDays } from '@/lib/payables'
import { getCompanyProfile } from '@/lib/company/profile'
import { hasPermission } from '@/lib/permissions'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/prisma'

// Home: what was sold on each of the last 30 days, and what sells best. VAT is in it and returns are not taken off, so a day
// never changes later, but for a voided invoice. A person sees the till's sales with 'pos.approve' and the invoices with
// 'receivables.view', as on those pages; without either there is nothing to show.
export const SALES_DAYS = 30
export type SalesDay = { day: string; till: number; invoices: number }
export async function homeSales(user: Parameters<typeof hasPermission>[0]) {
  const till = hasPermission(user, 'pos.approve'), invoices = hasPermission(user, 'receivables.view')
  if (!till && !invoices) return null
  const [today, { timeZone }] = await Promise.all([companyToday(), getCompanyProfile()]), from = addDays(today, 1 - SALES_DAYS), before = addDays(from, -SALES_DAYS)
  const soldOn = Prisma.sql`((o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})::date`
  const sales = Prisma.sql`SELECT ${soldOn} AS d, o."grandTotal" AS till, 0 AS invoices FROM "Order" o WHERE ${till} AND o."channel" = 'pos' AND ${soldOn} BETWEEN ${before}::date AND ${today}::date
    UNION ALL SELECT i."issuedOn"::date, 0, i."total" FROM "CustomerInvoice" i WHERE ${invoices} AND i."voidedAt" IS NULL AND i."issuedOn"::date BETWEEN ${before}::date AND ${today}::date`
  const lines = Prisma.sql`SELECT l."productId", l."totalPrice" AS total FROM "OrderItem" l JOIN "Order" o ON o."id" = l."orderId" WHERE ${till} AND o."channel" = 'pos' AND ${soldOn} BETWEEN ${from}::date AND ${today}::date
    UNION ALL SELECT l."productId", l."total" FROM "CustomerInvoiceLine" l JOIN "CustomerInvoice" i ON i."id" = l."invoiceId" WHERE ${invoices} AND i."voidedAt" IS NULL AND i."issuedOn"::date BETWEEN ${from}::date AND ${today}::date`
  const [rows, best] = await Promise.all([
    db.$queryRaw<SalesDay[]>`SELECT to_char(g, 'YYYY-MM-DD') AS day, COALESCE(sum(s.till), 0)::float8 AS till, COALESCE(sum(s.invoices), 0)::float8 AS invoices FROM generate_series(${before}::date, ${today}::date, interval '1 day') g LEFT JOIN (${sales}) s ON s.d = g::date GROUP BY g ORDER BY g`,
    db.$queryRaw<{ id: string; name: string; total: number }[]>`SELECT p."id", p."name", sum(l.total)::float8 AS total FROM (${lines}) l JOIN "Product" p ON p."id" = l."productId" GROUP BY p."id", p."name" HAVING sum(l.total) > 0 ORDER BY total DESC, p."name" LIMIT 6`,
  ])
  const sum = (list: SalesDay[]) => list.reduce((n, r) => n + r.till + r.invoices, 0), days = rows.slice(-SALES_DAYS)
  return { till, invoices, days, total: sum(days), before: sum(rows.slice(0, -SALES_DAYS)), best }
}
