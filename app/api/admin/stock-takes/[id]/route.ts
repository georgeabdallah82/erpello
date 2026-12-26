import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { readUnit } from '@/lib/stock'
import { cancelTake, countItem, postTake, removeCount } from '@/lib/stock-takes'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('inventory.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'count': {
      const unit = readUnit(body), line = await countItem(actor.id, id, unit, body.counted)
      await audit(actor.id, 'stock_take.counted', 'StockTake', id, { ...unit, expected: line.expected, counted: line.counted })
      return reply({ expected: line.expected, counted: line.counted })
    }
    case 'remove': await removeCount(id, String(body.lineId ?? '')); await audit(actor.id, 'stock_take.count_removed', 'StockTake', id); return reply({ ok: true })
    case 'post': {
      // Many quantities, and later the books, change at once: the password or a 2-step code again.
      await assertRecentSignIn(actor)
      const { take, totals } = await postTake(actor.id, id)
      await audit(actor.id, 'stock_take.posted', 'StockTake', id, { number: take.number, opening: take.opening, ...totals })
      return reply({ changed: totals.changed })
    }
    case 'cancel': { const take = await cancelTake(id); await audit(actor.id, 'stock_take.cancelled', 'StockTake', id, { number: take.number }); return reply({ ok: true }) }
    default: throw userError('error.invalid')
  }
})
