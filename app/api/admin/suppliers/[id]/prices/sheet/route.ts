import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { db } from '@/lib/prisma'
import { importPrices, priceSheet } from '@/lib/supplier-prices'
import { MAX_FILE_BYTES, readTable } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
// The supplier's prices in Excel, with what they sell and has no price yet.
export const GET = route(async (_req, { params }: Params) => {
  const actor = await requirePermission('purchaseOrders.manage')
  const supplier = await db.supplier.findUnique({ where: { id: (await params).id }, select: { id: true, name: true } })
  if (!supplier) throw userError('suppliers.err.gone', 404)
  const file = await priceSheet(supplier, (await getI18n()).t)
  await audit(actor.id, 'supplier_price.exported', 'Supplier', supplier.id, { supplier: supplier.name })
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="prices.xlsx"', 'Cache-Control': 'private, no-store' } })
})
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('purchaseOrders.manage')
  const { id } = await params
  if (Number(req.headers.get('content-length') || 0) > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  const { done, problems } = await importPrices(id, await readTable(new Uint8Array(await req.arrayBuffer())))
  if (done && (done.added || done.changed)) await audit(actor.id, 'supplier_price.imported', 'Supplier', id, { supplier: done.supplier, added: done.added, changed: done.changed, prices: done.changes })
  return reply({ done: done && { added: done.added, changed: done.changed, same: done.same }, problems: problems.slice(0, 50), more: Math.max(0, problems.length - 50) })
})
