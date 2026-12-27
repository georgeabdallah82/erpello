import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { savePaper, savePaperLook } from '@/lib/papers-server'

// How every document looks, or one kind of document (`kind`).
export const PATCH = route(async req => {
  const actor = await requirePermission('settings.manage'), body = await req.json() as Record<string, unknown>
  if (body.kind === undefined) await audit(actor.id, 'papers.look', 'CompanyProfile', '1', await savePaperLook(body))
  else { const saved = await savePaper(body); await audit(actor.id, 'papers.changed', 'PaperSetting', saved.kind, saved) }
  return reply({ ok: true })
})
