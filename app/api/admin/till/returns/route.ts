import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { createReturn } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), body = await req.json() as Record<string, unknown>, { back, again } = await createReturn(actor, String(body.saleId ?? ''), body)
  if (!again) await audit(actor.id, 'sale.returned', 'ReturnRequest', back.id, { number: back.number, total: back.refundAmount, reason: back.reason, approvedById: back.approvedById })
  return reply({ id: back.id, number: back.number }, 201)
})
