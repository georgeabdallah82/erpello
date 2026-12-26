import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { createBill } from '@/lib/payables-server'

export const POST = route(async req => {
  const actor = await requirePermission('payables.manage')
  const { bill, again } = await createBill(actor.id, await req.json() as Record<string, unknown>)
  if (!again) await audit(actor.id, 'bill.created', 'SupplierBill', bill.id, { number: bill.number, total: bill.total, vatAmount: bill.vatAmount })
  return reply({ id: bill.id })
})
