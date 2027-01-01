import { refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { currentCompany } from '@/lib/company/current'
import { countTry } from '@/lib/control/limits'
import { getI18n } from '@/lib/i18n/server'
import { pointsOf } from '@/lib/points-server'
import { db } from '@/lib/prisma'
import { createSale, receiptOf } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), body = await req.json() as Record<string, unknown>
  if (body.giftCard) refuseOver(await countTry(`gift:${(await currentCompany()).id}:${actor.id}`, 120, 60 * 60_000))
  const { sale, again, checks, back } = await createSale(actor, body)
  if (!again) await audit(actor.id, sale.sentAt ? 'sale.late' : 'sale.created', 'Order', sale.id, { number: sale.orderNumber, total: sale.grandTotal, vatAmount: sale.taxTotal, discount: sale.discountTotal, approvedById: sale.approvedById, ...(sale.couponCode ? { code: sale.couponCode } : {}), ...(sale.sentAt ? { madeAt: sale.createdAt, toCheck: checks.map(c => c.what) } : {}) })
  if (back) await audit(actor.id, 'sale.returned', 'ReturnRequest', back.id, { number: back.number, total: back.refundAmount, reason: back.reason, approvedById: back.approvedById, exchange: sale.orderNumber })
  return reply({ id: sale.id, number: sale.orderNumber, toCheck: checks.length, ...(sale.sentAt ? {} : { receipt: await receiptOf(sale.id, await getI18n()), points: sale.userId ? await pointsOf(db, sale.userId) : null }) }, 201)
})
