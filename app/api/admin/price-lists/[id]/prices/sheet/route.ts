import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { importList, listSheet } from '@/lib/price-lists'
import { db } from '@/lib/prisma'
import { MAX_FILE_BYTES, readTable } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const GET = route(async (_req, { params }: Params) => {
  const actor = await requirePermission('priceLists.manage')
  const list = await db.priceList.findUnique({ where: { id: (await params).id }, select: { id: true, name: true } })
  if (!list) throw userError('lists.err.gone', 404)
  const file = await listSheet(list, (await getI18n()).t)
  await audit(actor.id, 'price_list.exported', 'PriceList', list.id, { list: list.name })
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="price-list.xlsx"', 'Cache-Control': 'private, no-store' } })
})
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('priceLists.manage')
  const { id } = await params
  if (Number(req.headers.get('content-length') || 0) > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  const { done, problems } = await importList(id, await readTable(new Uint8Array(await req.arrayBuffer())))
  if (done && (done.added || done.changed)) await audit(actor.id, 'price_list.imported', 'PriceList', id, { list: done.list, added: done.added, changed: done.changed, prices: done.changes })
  return reply({ done: done && { added: done.added, changed: done.changed, same: done.same }, problems: problems.slice(0, 50), more: Math.max(0, problems.length - 50) })
})
