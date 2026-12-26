import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveTransfer } from '@/lib/transfers'

export const POST = route(async req => {
  const actor = await requirePermission('transfers.manage')
  const transfer = await saveTransfer(null, await req.json())
  await audit(actor.id, 'transfer.created', 'InventoryTransfer', transfer.id, { reference: transfer.reference })
  return reply({ id: transfer.id }, 201)
})
