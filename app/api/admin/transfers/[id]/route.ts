import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { cancelTransfer, receiveTransfer, saveTransfer, sendTransfer } from '@/lib/transfers'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('transfers.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  const done = async (action: string, transfer: { reference: string; updatedAt: Date }, more = {}) => { await audit(actor.id, `transfer.${action}`, 'InventoryTransfer', id, { reference: transfer.reference, ...more }); return reply({ updatedAt: transfer.updatedAt.toISOString() }) }
  switch (body.action) {
    case 'save': return done('updated', await saveTransfer(id, body))
    case 'send': return done('sent', await sendTransfer(actor.id, id, body.seen, body.serials))
    case 'receive': { const { transfer, missing } = await receiveTransfer(actor.id, id, body.received, body.seen, body.lost); return done('received', transfer, { missing }) }
    case 'cancel': { const { transfer, returned } = await cancelTransfer(actor.id, id, body.seen); return done('cancelled', transfer, { returned }) }
    default: throw userError('error.invalid')
  }
})
