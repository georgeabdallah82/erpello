import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requireFeature, requirePermission } from '@/lib/auth'
import { debitBill, returnGoods, voidBill } from '@/lib/payables-server'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('payables.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'void': {
      await assertRecentSignIn(actor)
      const bill = await voidBill(actor.id, id, body.reason)
      await audit(actor.id, 'bill.voided', 'SupplierBill', id, { number: bill.number, total: bill.total, reason: bill.voidReason })
      return reply({ ok: true })
    }
    case 'return': {
      const { goods, again } = await returnGoods(actor.id, id, body)
      if (!again) await audit(actor.id, 'bill.goods_returned', 'SupplierReturn', goods.id, { number: goods.number, total: goods.total, refund: goods.refundAmount })
      return reply({ number: goods.number })
    }
    case 'debit': {
      requireFeature(actor, 'supplierDebits')
      const { note, again } = await debitBill(actor.id, id, body)
      if (!again) await audit(actor.id, 'bill.debited', 'SupplierReturn', note.id, { number: note.number, total: note.total, reason: note.reason })
      return reply({ id: note.id })
    }
    default: throw userError('error.invalid')
  }
})
