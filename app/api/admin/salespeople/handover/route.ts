import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { handOver } from '@/lib/salespeople-server'

export const POST = route(async req => {
  const actor = await requirePermission('salespeople.manage'), body = await req.json() as Record<string, unknown>, done = await handOver(body)
  await audit(actor.id, 'salesperson.handover', 'Salesperson', String(body.to), { ...done, since: body.since || null })
  return reply(done)
})
