import { reply, route } from '@/lib/api'
import { requirePermission } from '@/lib/auth'
import { whatTheyPay } from '@/lib/price-lists'
import { readUnit } from '@/lib/stock'

// What this customer pays for an item (?productId, ?variantId), by the piece and by each of its packs.
export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  await requirePermission('priceLists.view')
  return reply(await whatTheyPay((await params).id, readUnit(Object.fromEntries(new URL(req.url).searchParams))))
})
