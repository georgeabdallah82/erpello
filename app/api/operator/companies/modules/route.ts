import { reply, route } from '@/lib/api'
import { assertOperatorConfirmed, operatorLog, requireOperator, setCompanyModules } from '@/lib/control/operators'
import { readOff } from '@/lib/features'
import { readModules } from '@/lib/modules'

// What a client has bought, and which parts of it are off. It counts from their next click, and nothing of theirs is deleted.
export const PATCH = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const body = await req.json() as { id?: unknown; modules?: unknown; off?: unknown }, id = String(body.id ?? ''), modules = readModules(body.modules), off = readOff(body.off)
  await setCompanyModules(id, modules, off)
  await operatorLog(operator.id, 'modules_changed', id, { modules, off })
  return reply({ ok: true })
})
