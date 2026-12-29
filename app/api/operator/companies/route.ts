import { reply, route } from '@/lib/api'
import { createCompany } from '@/lib/control/new-company'
import { assertOperatorConfirmed, operatorLog, requireOperator, setCompanyStatus } from '@/lib/control/operators'
import { readOff } from '@/lib/features'
import { readModules } from '@/lib/modules'
import { userError } from '@/lib/user-error'

// Adds a company to an empty database, and gives back its owner's one-use link.
export const POST = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const body = await req.json() as Record<string, unknown>
  const { company, token } = await createCompany({ name: String(body.name ?? ''), ownerName: String(body.ownerName ?? ''), ownerEmail: String(body.ownerEmail ?? ''), databaseUrl: body.databaseUrl, canary: body.canary === true, modules: readModules(body.modules), off: readOff(body.off) })
  await operatorLog(operator.id, 'company_added', company.id, { name: company.name })
  return reply({ name: company.name, path: `/join/${token}`, kind: 'join' }, 201)
})
// Off: nobody of that company can open it, from the next click on. Nothing is deleted, and it can be turned on again.
export const PATCH = route(async req => {
  const operator = await requireOperator()
  await assertOperatorConfirmed(operator)
  const body = await req.json() as { id?: unknown; status?: unknown }, status = body.status === 'active' ? 'active' : body.status === 'suspended' ? 'suspended' : null
  if (!status) throw userError('error.invalid')
  const id = String(body.id ?? '')
  if (!await setCompanyStatus(id, status)) throw userError('operator.err.changed', 409)
  await operatorLog(operator.id, status === 'active' ? 'company_on' : 'company_off', id)
  return reply({ ok: true })
})
