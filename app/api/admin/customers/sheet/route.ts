import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { customerSheet, importCustomers } from '@/lib/customers'
import { getI18n } from '@/lib/i18n/server'
import { hasPermission } from '@/lib/permissions'
import { MAX_FILE_BYTES, readTable } from '@/lib/table-file'
import { userError } from '@/lib/user-error'

export const GET = route(async () => {
  const actor = await requirePermission('customers.manage')
  const { file, count } = await customerSheet({ q: '' }, (await getI18n()).t)
  await audit(actor.id, 'customer.exported', 'Customer', undefined, { count })
  return new Response(file, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="customers.xlsx"', 'Cache-Control': 'private, no-store' } })
})
export const POST = route(async req => {
  const actor = await requirePermission('customers.manage')
  if (Number(req.headers.get('content-length') || 0) > MAX_FILE_BYTES) throw userError('import.err.size', 413)
  const { done, problems } = await importCustomers(await readTable(new Uint8Array(await req.arrayBuffer())), { groups: hasPermission(actor, 'customerTags.manage'), lists: false })
  if (done && (done.added || done.changed)) await audit(actor.id, 'customer.imported', 'Customer', undefined, { added: done.added, changed: done.changed })
  return reply({ done, problems: problems.slice(0, 50), more: Math.max(0, problems.length - 50) })
})
