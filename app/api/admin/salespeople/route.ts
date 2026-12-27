import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveSalesperson } from '@/lib/salespeople-server'

const said = (p: Awaited<ReturnType<typeof saveSalesperson>>) => ({ name: p.name, commission: p.commissionBps / 100, active: p.active })
export const POST = route(async req => {
  const actor = await requirePermission('salespeople.manage'), p = await saveSalesperson(null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'salesperson.saved', 'Salesperson', p.id, said(p))
  return reply({ id: p.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('salespeople.manage'), body = await req.json() as Record<string, unknown>, p = await saveSalesperson(String(body.id || '-'), body)
  await audit(actor.id, 'salesperson.saved', 'Salesperson', p.id, said(p))
  return reply({ id: p.id })
})
