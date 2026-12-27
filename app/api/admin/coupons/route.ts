import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { saveCoupon } from '@/lib/codes-server'

type Saved = Awaited<ReturnType<typeof saveCoupon>>
const said = (c: Saved) => ({ code: c.code, percent: c.percentBps && c.percentBps / 100, amount: c.amount, active: c.active })
export const POST = route(async req => {
  const actor = await requirePermission('coupons.manage'), c = await saveCoupon(null, await req.json() as Record<string, unknown>)
  await audit(actor.id, 'coupon.saved', 'Coupon', c.id, said(c))
  return reply({ id: c.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('coupons.manage'), body = await req.json() as Record<string, unknown>, c = await saveCoupon(String(body.id || '-'), body)
  await audit(actor.id, 'coupon.saved', 'Coupon', c.id, said(c))
  return reply({ id: c.id })
})
