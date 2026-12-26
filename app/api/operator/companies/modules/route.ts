import { reply, route } from '@/lib/api'
import { assertOperatorConfirmed, operatorLog, requireOperator, setCompanyModules } from '@/lib/control/operators'
import { readModules } from '@/lib/modules'

// What a client has bought. It counts from their next click, and nothing of theirs is deleted.
export const PATCH = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const body = await req.json() as { id?: unknown; modules?: unknown }, id = String(body.id ?? ''), modules = readModules(body.modules)
  await setCompanyModules(id, modules)
  await operatorLog(operator.id, 'modules_changed', id, { modules })
  return reply({ ok: true })
})
