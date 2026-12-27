import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { assertRecentSignIn, requirePermission } from '@/lib/auth'
import { saveTerms, writeOff } from '@/lib/receivables-server'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('receivables.manage')
  const { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'terms': {
      const terms = await saveTerms(actor.id, id, body)
      await audit(actor.id, 'customer.terms_changed', 'Customer', id, terms)
      return reply({ ok: true })
    }
    case 'writeOff': {
      await assertRecentSignIn(actor)
      const { entry, again } = await writeOff(actor.id, { ...body, customerId: id })
      if (!again) await audit(actor.id, 'write_off.created', 'CustomerAccountEntry', entry.id, { number: entry.number, amount: -entry.amount, reason: entry.note })
      return reply({ number: entry.number })
    }
    default: throw userError('error.invalid')
  }
})
