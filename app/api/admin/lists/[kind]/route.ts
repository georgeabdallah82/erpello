import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { LISTS, LIST_NEEDS, type ListKind } from '@/lib/lists'
import { saveRow } from '@/lib/lists-server'
import { userError } from '@/lib/user-error'

// Taxes, extra fees, reasons for a discount, ways to deliver: one row, new or changed.
const TABLE: Record<ListKind, string> = { taxes: 'Tax', fees: 'Fee', 'discount-reasons': 'DiscountReason', 'delivery-types': 'DeliveryType' }
type At = { params: Promise<{ kind: string }> }
async function kindOf({ params }: At) {
  const { kind } = await params, found = LISTS.find(k => k === kind)
  if (!found) throw userError('smallLists.err.gone', 404)
  const need = LIST_NEEDS[found]
  if (need) await requirePermission(need)
  return found
}
export const POST = route(async (req, at: At) => {
  const actor = await requirePermission('settings.manage'), kind = await kindOf(at), row = await saveRow(kind, null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'list.added', TABLE[kind], row.id, { name: row.name })
  return reply({ id: row.id }, 201)
})
export const PATCH = route(async (req, at: At) => {
  const actor = await requirePermission('settings.manage'), kind = await kindOf(at), body = await req.json() as Record<string, unknown>, { id: _id, ...what } = body, row = await saveRow(kind, String(body.id ?? ''), body)
  await audit(actor.id, 'list.changed', TABLE[kind], row.id, what)
  return reply({ id: row.id })
})
