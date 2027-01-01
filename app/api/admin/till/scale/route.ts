import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveScale } from '@/lib/till-server'

export const PATCH = route(async req => {
  const actor = await requirePermission('pos.approve'), rule = await saveScale(((await req.json()) as Record<string, unknown>).rule)
  await audit(actor.id, 'till.scale', 'CompanyProfile', '1', { ...(rule ?? { value: 'NONE' }) })
  return reply({ ok: true })
})
