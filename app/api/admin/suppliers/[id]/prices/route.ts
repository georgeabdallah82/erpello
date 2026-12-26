import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { pricesOf, removePrice, savePrice } from '@/lib/supplier-prices'

type Params = { params: Promise<{ id: string }> }
// What they ask for these products (?products=id,id), for the lines of an order.
export const GET = route(async (req, { params }: Params) => {
  await requirePermission('purchaseOrders.manage')
  return reply({ prices: await pricesOf((await params).id, (new URL(req.url).searchParams.get('products') ?? '').split(',').filter(Boolean).slice(0, 100)) })
})
// Adds a price, or changes the one there is for the same item and pack.
export const POST = route(async (req, { params }: Params) => {
  const actor = await requirePermission('purchaseOrders.manage')
  const { id } = await params, { supplier, name, changes, added } = await savePrice(id, await req.json() as Record<string, unknown>)
  if (changes.length) await audit(actor.id, 'supplier_price.saved', 'Supplier', id, { supplier, name, from: changes[0].from ?? undefined, to: changes[0].to })
  return reply({ added })
})
export const DELETE = route(async (req, { params }: Params) => {
  const actor = await requirePermission('purchaseOrders.manage')
  const { id } = await params, gone = await removePrice(id, String((await req.json()).id ?? ''))
  await audit(actor.id, 'supplier_price.removed', 'Supplier', id, gone)
  return reply({ ok: true })
})
