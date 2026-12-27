import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { tillList, tillNow } from '@/lib/till-server'
import { userError } from '@/lib/user-error'

// Everything on sale, for the cashier's own open till to keep in case the internet goes down.
export const GET = route(async () => {
  const user = await requirePermission('pos.sell'), { shift } = await tillNow(user.id)
  if (!shift) throw userError('till.err.closed', 409, 'NO_SHIFT')
  return reply({ at: new Date().toISOString(), items: await tillList(shift.register.locationId) })
})
