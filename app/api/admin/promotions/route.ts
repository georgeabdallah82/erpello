import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { savePromotion } from '@/lib/promotions-server'

const said = (p: Awaited<ReturnType<typeof savePromotion>>) => ({ name: p.name, kind: p.kind, percent: p.percentBps / 100, active: p.active })
export const POST = route(async req => {
  const actor = await requirePermission('promotions.manage'), p = await savePromotion(null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'promotion.saved', 'Promotion', p.id, said(p))
  return reply({ id: p.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('promotions.manage'), body = await req.json() as Record<string, unknown>, p = await savePromotion(String(body.id || '-'), body)
  await audit(actor.id, 'promotion.saved', 'Promotion', p.id, said(p))
  return reply({ id: p.id })
})
