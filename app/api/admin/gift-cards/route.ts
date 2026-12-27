import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { giveCard } from '@/lib/gift-cards-server'

// A card given for nothing. One that is paid for is sold at the till.
export const POST = route(async req => {
  const actor = await requirePermission('giftCards.manage'), body = await req.json() as Record<string, unknown>, { card, again } = await giveCard(actor.id, body)
  if (!again) await audit(actor.id, 'giftCard.given', 'GiftCard', card.id, { last4: card.last4, amount: body.amount })
  return reply({ id: card.id }, 201)
})
