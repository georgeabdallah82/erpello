import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { settlePayment } from '@/lib/online-payments'
import { createCreditNote, voidInvoice } from '@/lib/receivables-server'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
// An invoice is never changed: it is voided, or part of it is credited.
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('receivables.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'void': {
      await assertRecentSignIn(actor)
      const invoice = await voidInvoice(actor.id, id, body.reason)
      await audit(actor.id, 'invoice.voided', 'CustomerInvoice', id, { number: invoice.number, total: invoice.total, reason: String(body.reason).trim().slice(0, 200) })
      return reply({ ok: true })
    }
    case 'credit': {
      const { note, again } = await createCreditNote(actor.id, id, body)
      if (!again) await audit(actor.id, 'credit_note.created', 'CreditNote', note.id, { number: note.number, total: note.total, vatAmount: note.vatAmount, payout: note.payoutAmount, reason: note.reason })
      return reply({ id: note.id })
    }
    // "Check": a customer says they paid by card.
    case 'checkPayment': {
      const tried = await settlePayment(body.ref, 'staff', id)
      if (!tried) throw userError('pay.err.gone', 404)
      await audit(actor.id, 'online.checked', 'CustomerInvoice', id, { ref: tried.gatewayRef, status: tried.status })
      return reply({ status: tried.status })
    }
    default: throw userError('error.invalid')
  }
})
