import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { startTake } from '@/lib/stock-takes'

export const POST = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const take = await startTake(actor.id, await req.json())
  await audit(actor.id, 'stock_take.started', 'StockTake', take.id, { number: take.number, opening: take.opening })
  return reply({ id: take.id }, 201)
})
