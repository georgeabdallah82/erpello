import { route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { companyToday } from '@/lib/batches'
import { getI18n } from '@/lib/i18n/server'
import { exportStockValue, readValueFilter } from '@/lib/stock-value'

// What the page shows, as an Excel file.
export const GET = route(async req => {
  const actor = await requirePermission('stockValue.view'), filter = readValueFilter(Object.fromEntries(new URL(req.url).searchParams))
  const { file, count } = await exportStockValue(filter, (await getI18n()).t)
  await audit(actor.id, 'stock_value.exported', 'Product', undefined, { count, q: filter.q || undefined, location: filter.at || undefined, noCost: filter.noCost || undefined })
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="stock-value-${await companyToday()}.xlsx"`, 'Cache-Control': 'private, no-store' } })
})
