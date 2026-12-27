import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { closeCard } from '@/lib/gift-cards-server'

export const PATCH = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requirePermission('giftCards.manage'), { card, left } = await closeCard(actor.id, (await params).id, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'giftCard.closed', 'GiftCard', card.id, { last4: card.last4, left })
  return reply({ id: card.id })
})
