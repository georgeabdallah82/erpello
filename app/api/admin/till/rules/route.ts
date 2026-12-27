import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveRules } from '@/lib/till-server'

export const PATCH = route(async req => {
  const actor = await requirePermission('pos.approve'), rules = await saveRules(await req.json() as Record<string, unknown>)
  await audit(actor.id, 'till.rules', 'CompanyProfile', '1', rules)
  return reply({ ok: true })
})
