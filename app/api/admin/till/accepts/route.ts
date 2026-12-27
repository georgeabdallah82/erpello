import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'

// Whether the till takes discount codes, and gift cards.
export const PATCH = route(async req => {
  const { what, on } = await req.json() as { what?: unknown; on?: unknown }
  if ((what !== 'codes' && what !== 'giftCards') || typeof on !== 'boolean') throw userError('error.invalid')
  const actor = await requirePermission(what === 'codes' ? 'coupons.manage' : 'giftCards.manage')
  await db.companyProfile.update({ where: { id: 1 }, data: what === 'codes' ? { tillCodes: on } : { tillGiftCards: on } })
  await audit(actor.id, 'till.accepts', 'CompanyProfile', '1', { what, on })
  return reply({ ok: true })
})
