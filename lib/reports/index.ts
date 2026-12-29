import { getCompanyProfile } from '@/lib/company/profile'
import { companyToday } from '@/lib/batches'
import { getI18n } from '@/lib/i18n/server'
import type { MessageKey } from '@/lib/i18n'
import { hasPermission, type Permission, type PermissionSubject } from '@/lib/permissions'
import { MAX_ROWS, reportSheet, type Part, type Report } from '@/lib/report'
import { owedReport, readOwedFilter } from '@/lib/reports/owed'
import { peopleReport, readPeopleFilter } from '@/lib/reports/people'
import { priceReport, readPriceFilter } from '@/lib/reports/prices'
import { readSalesFilter, salesReport, type Context } from '@/lib/reports/sales'
import { readStockFilter, stockReport } from '@/lib/reports/stock'
import { userError } from '@/lib/user-error'
import { buildXlsx } from '@/lib/xlsx'

type Query = Record<string, string | undefined>
type Made = { label: MessageKey; needs: Permission[]; make: (query: Query, today: string, c: Context, part: Part) => Promise<Report> }
// Every report, what someone needs to see it, and how it is made. The pages and the file both come here.
export const REPORTS = {
  sales: { label: 'page.reportSales', needs: ['reports.view'], make: (q, today, c, part) => salesReport(readSalesFilter(q, today), c, part) },
  customers: { label: 'page.customers', needs: ['reports.view'], make: (q, today, c, part) => peopleReport(readPeopleFilter(q, today), c, part) },
  owed: { label: 'page.receivables', needs: ['reports.view', 'receivables.view'], make: (q, today, c, part) => owedReport(readOwedFilter(q), today, c, part) },
  stock: { label: 'area.stock', needs: ['reports.view', 'stockValue.view'], make: (q, today, c, part) => stockReport(readStockFilter(q, today), c, part) },
  prices: { label: 'page.reportPrices', needs: ['reports.view'], make: (q, _today, c, part) => priceReport(readPriceFilter(q), c, part) },
} satisfies Record<string, Made>
export type ReportId = keyof typeof REPORTS
export const isReport = (id: string): id is ReportId => Object.hasOwn(REPORTS, id)
export const maySee = (user: PermissionSubject, id: ReportId) => (REPORTS[id].needs as Permission[]).every(p => hasPermission(user, p))

export async function reportContext(user: PermissionSubject): Promise<{ context: Context; today: string }> {
  const [{ t, locale }, { timeZone }, today] = await Promise.all([getI18n(), getCompanyProfile(), companyToday()])
  return { context: { t, locale, user, zone: timeZone }, today }
}
// The same report as a file, every row of it.
export async function reportFile(id: ReportId, query: Query, user: PermissionSubject) {
  const { context, today } = await reportContext(user), r = await REPORTS[id].make(query, today, context, { page: 1, size: MAX_ROWS + 1 })
  if (r.count > MAX_ROWS) throw userError('import.err.exportRows', 400, undefined, { max: MAX_ROWS })
  return { file: await buildXlsx([reportSheet(context.t(REPORTS[id].label), r, context.t)]), count: r.count, today }
}
