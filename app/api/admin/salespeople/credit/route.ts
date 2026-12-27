import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { setCredit } from '@/lib/salespeople-server'

// Who made a till sale (orderId) or an invoice (invoiceId): salespersonId, or nobody.
export const PATCH = route(async req => {
  const actor = await requirePermission('salespeople.manage'), { of, number, before, now, changed } = await setCredit(await req.json() as Record<string, unknown>)
  if (changed) await audit(actor.id, 'salesperson.credited', 'orderId' in of ? 'Order' : 'CustomerInvoice', 'orderId' in of ? of.orderId : of.invoiceId, { number, before, now })
  return reply({ ok: true })
})
