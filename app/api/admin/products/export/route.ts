import { route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getCompanyProfile } from '@/lib/company/profile'
import { getI18n } from '@/lib/i18n/server'
import { productFilter } from '@/lib/product-filter'
import { exportProducts } from '@/lib/product-import'

// The products the list shows, as an Excel file; with ?template=1 only the column names. It has the costs in it, so
// it is for people who manage products.
export const GET = route(async req => {
  const actor = await requirePermission('products.manage')
  const { t } = await getI18n(), query = Object.fromEntries(new URL(req.url).searchParams), template = query.template === '1', { exact, ...filter } = productFilter(query)
  const { file, count } = await exportProducts(template ? null : exact, t)
  if (!template) await audit(actor.id, 'product.exported', 'Product', undefined, { count, q: filter.q || undefined, status: filter.status, category: filter.category || undefined })
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: (await getCompanyProfile()).timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="products-${template ? 'template' : day}.xlsx"`, 'Cache-Control': 'private, no-store' } })
})
