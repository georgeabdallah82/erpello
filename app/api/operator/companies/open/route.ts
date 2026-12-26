import { reply, route } from '@/lib/api'
import { assertOperatorConfirmed, operatorLog, requireOperator } from '@/lib/control/operators'
import { openAsOperator } from '@/lib/control/visits'
import { setTicket } from '@/lib/session'

// Goes into a client's company. From then on /admin is that company, until the super admin leaves it or signs out.
export const POST = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const company = await openAsOperator(operator, String((await req.json() as { id?: unknown }).id ?? ''))
  await operatorLog(operator.id, 'company_opened', company.id)
  await setTicket('op-company', operator.id, company.id)
  return reply({ ok: true })
})
