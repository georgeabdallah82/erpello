import { route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { isReport, maySee, reportFile } from '@/lib/reports'
import { userError } from '@/lib/user-error'

// What a report's page shows, every row of it, as an Excel file.
export const GET = route(async (req, { params }: { params: Promise<{ report: string }> }) => {
  const actor = await requirePermission('reports.view'), { report } = await params
  if (!isReport(report)) throw userError('error.invalid', 404)
  if (!maySee(actor, report)) throw userError('error.forbidden', 403)
  const query = Object.fromEntries(new URL(req.url).searchParams), { file, count, today } = await reportFile(report, query, actor)
  await audit(actor.id, 'report.exported', 'Report', report, { report, count, ...(query.from ? { from: query.from.slice(0, 10), to: query.to?.slice(0, 10) } : {}) })
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${report}-${today}.xlsx"`, 'Cache-Control': 'private, no-store' } })
})
