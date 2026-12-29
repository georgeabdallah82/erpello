import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { dropHeld, holdReturn } from '@/lib/held-returns-server'

// A return left for later, and one that is not needed after all.
export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), body = await req.json() as Record<string, unknown>, { sale, held } = await holdReturn(actor.id, String(body.saleId ?? ''), body)
  await audit(actor.id, 'return.held', 'Order', sale.id, { number: sale.orderNumber, reason: held.reason })
  return reply({ id: held.id }, 201)
})
export const DELETE = route(async req => {
  const actor = await requirePermission('pos.sell'), { id } = await req.json() as { id?: unknown }, held = await dropHeld(actor.id, String(id ?? ''))
  await audit(actor.id, 'return.dropped', 'Order', held.orderId, { number: held.order.orderNumber, reason: held.reason })
  return reply({ ok: true })
})
