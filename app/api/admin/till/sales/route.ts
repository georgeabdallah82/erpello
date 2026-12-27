import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getI18n } from '@/lib/i18n/server'
import { createSale, receiptOf } from '@/lib/till-server'

export const POST = route(async req => {
  const actor = await requirePermission('pos.sell'), { sale, again } = await createSale(actor, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'sale.created', 'Order', sale.id, { number: sale.orderNumber, total: sale.grandTotal, vatAmount: sale.taxTotal, discount: sale.discountTotal, approvedById: sale.approvedById })
  return reply({ id: sale.id, number: sale.orderNumber, receipt: await receiptOf(sale.id, await getI18n()) }, 201)
})
