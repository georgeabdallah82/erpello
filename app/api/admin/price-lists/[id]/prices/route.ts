import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { itemOf, removeListPrice, setListPrice } from '@/lib/price-lists'
import { readUnit } from '@/lib/stock'

type Params = { params: Promise<{ id: string }> }
// An item with its normal price and its packs (?productId, ?variantId), to give it a price here.
export const GET = route(async req => {
  await requirePermission('priceLists.manage')
  return reply(await itemOf(readUnit(Object.fromEntries(new URL(req.url).searchParams))))
})
// Adds a price, or changes the one there is for the same item and pack.
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('priceLists.manage')
  const { id } = await params, { list, name, changes, added } = await setListPrice(id, await req.json() as Record<string, unknown>)
  if (changes.length) await audit(actor.id, 'price_list.price_set', 'PriceList', id, { list, name, from: changes[0].from ?? undefined, to: changes[0].to })
  return reply({ added })
})
export const DELETE = route(async (req, { params }: Params) => {
  const actor = await requirePermission('priceLists.manage')
  const { id } = await params, gone = await removeListPrice(id, String((await req.json()).id ?? ''))
  await audit(actor.id, 'price_list.price_removed', 'PriceList', id, gone)
  return reply({ ok: true })
})
