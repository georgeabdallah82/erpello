import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { tradeOf } from '@/lib/till-server'

// What can still come back of a sale, by the ?number on its receipt, to be exchanged in a new one.
export const GET = route(async req => {
  await requirePermission('pos.sell')
  return reply(await tradeOf(new URL(req.url).searchParams.get('number')))
})
