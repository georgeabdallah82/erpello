import { refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { companyToday } from '@/lib/batches'
import { currentCompany } from '@/lib/company/current'
import { countTry } from '@/lib/control/limits'
import { giftCardFor } from '@/lib/gift-cards-server'
import { sellGiftCard } from '@/lib/till-server'

// What is left on a card, before it pays. Its code comes in a header, so it is in no address and no log, and so many times an hour,
// so codes can't be tried one after another.
export const GET = route(async req => {
  const actor = await requirePermission('pos.sell'); refuseOver(await countTry(`gift:${(await currentCompany()).id}:${actor.id}`, 120, 60 * 60_000))
  const { last4, left } = await giftCardFor(req.headers.get('x-gift-card'), await companyToday())
  return reply({ last4, left })
})
export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), body = await req.json() as Record<string, unknown>, { card, again } = await sellGiftCard(actor, body)
  if (!again) await audit(actor.id, 'giftCard.sold', 'GiftCard', card.id, { last4: card.last4, amount: body.amount, method: body.method })
  return reply({ id: card.id, last4: card.last4 }, 201)
})
