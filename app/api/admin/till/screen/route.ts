import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveTillScreen } from '@/lib/till-screen-server'

export const PUT = route(async req => {
  const actor = await requirePermission('pos.approve'), saved = await saveTillScreen(await req.json() as Record<string, unknown>)
  await audit(actor.id, 'till.screen', 'CompanyProfile', '1', saved)
  return reply({ ok: true })
})
