import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { db } from '@/lib/prisma'
import { countSheet, importCounts } from '@/lib/stock-takes'
import { MAX_FILE_BYTES, readTable } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
// An Excel file with every item, to write the counts in.
export const GET = route(async (_req, { params }: Params) => {
  await requirePermission('inventory.manage')
  const take = await db.stockTake.findUnique({ where: { id: (await params).id } })
  if (!take) throw userError('takes.err.gone', 404)
  return new Response(await countSheet(take, (await getI18n()).t), { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${take.number}.xlsx"`, 'Cache-Control': 'private, no-store' } })
})
// The same file, filled in. The counts are only counts: stock changes when the stock take is posted.
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('inventory.manage')
  const { id } = await params
  if (Number(req.headers.get('content-length') || 0) > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  const result = await importCounts(actor.id, id, await readTable(new Uint8Array(await req.arrayBuffer())))
  if (result.saved) await audit(actor.id, 'stock_take.counted', 'StockTake', id, { fromFile: result.saved })
  return reply({ ...result, problems: result.problems.slice(0, 50), more: Math.max(0, result.problems.length - 50) })
})
