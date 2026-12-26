import { reply, route } from '@/lib/api'
import { ownerLink } from '@/lib/control/new-company'
import { assertOperatorConfirmed, operatorLog, requireOperator } from '@/lib/control/operators'

// A new link for a company's owner who can't sign in, or whose first link ran out.
export const POST = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const body = await req.json() as { id?: unknown; email?: unknown }, id = String(body.id ?? ''), email = String(body.email ?? '').trim()
  const { kind, token } = await ownerLink(id, email)
  await operatorLog(operator.id, 'owner_link', id, { email, kind })
  return reply({ name: email, path: `/join/${token}`, kind }, 201)
})
