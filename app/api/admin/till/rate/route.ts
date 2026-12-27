import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { setRate } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.rates'), rate = await setRate(actor.id, (await req.json() as { rate?: unknown }).rate)
  await audit(actor.id, 'till.rate', 'PosExchangeRate', '', rate)
  return reply({ rate: rate.now })
})
