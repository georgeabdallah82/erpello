import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { createPriceList, deletePriceList, readPriceList, updatePriceList } from '@/lib/price-lists'

export const POST = route(async req => {
  const actor = await requirePermission('priceLists.manage')
  const list = await createPriceList(actor.id, readPriceList(await req.json()))
  await audit(actor.id, 'price_list.created', 'PriceList', list.id, { name: list.name, discountBps: list.discountBps })
  return reply({ id: list.id }, 201)
})
export const PATCH = route(async req => {
  const actor = await requirePermission('priceLists.manage')
  const body = await req.json() as Record<string, unknown>, { before, now } = await updatePriceList(String(body.id ?? ''), readPriceList(body)), say = (l: typeof now) => ({ name: l.name, discountBps: l.discountBps, group: l.customerTagId, active: l.active })
  await audit(actor.id, 'price_list.updated', 'PriceList', now.id, { name: now.name, from: say(before), to: say(now) })
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('priceLists.manage')
  const id = String((await req.json()).id ?? ''), gone = await deletePriceList(id)
  await audit(actor.id, 'price_list.deleted', 'PriceList', id, gone)
  return reply({ ok: true })
})
