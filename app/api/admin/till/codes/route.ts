import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { companyToday } from '@/lib/batches'
import { couponFor } from '@/lib/codes-server'

// Whether a discount ?code can be used now by this ?customer, and what it takes off. The sale looks again.
export const GET = route(async req => {
  await requirePermission('pos.sell'); const query = new URL(req.url).searchParams, { code, off } = await couponFor(query.get('code'), query.get('customer') || null, await companyToday())
  return reply({ code, off })
})
