import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { changeBatch, deleteBatch, recordBatch, writeOffBatch } from '@/lib/batches'
import { readUnit } from '@/lib/stock'

export const POST = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const body = await req.json() as Record<string, unknown>
  const batch = await recordBatch(actor.id, { unit: readUnit(body), locationId: body.locationId, lot: body.lot, expiresOn: body.expiresOn, receivedOn: body.receivedOn, quantity: body.quantity, note: body.note })
  await audit(actor.id, 'stock_batch.recorded', 'StockBatch', batch.id, { lot: batch.lot, expiresOn: batch.expiresOn, quantity: batch.receivedQty, productId: batch.productId, variantId: batch.variantId })
  return reply({ lot: batch.lot })
})
// action write-off: stock goes down. Otherwise what is written about the batch, and how many of it are left.
export const PATCH = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const body = await req.json() as Record<string, unknown>, id = String(body.id ?? '')
  if (body.action === 'write-off') {
    const batch = await writeOffBatch(actor.id, id, { quantity: body.quantity, reason: body.reason })
    await audit(actor.id, 'stock_batch.written_off', 'StockBatch', id, { lot: batch.lot, quantity: Number(body.quantity), reason: body.reason })
  } else {
    const batch = await changeBatch(id, { lot: body.lot, expiresOn: body.expiresOn, note: body.note, remaining: body.remaining, seen: body.seen })
    await audit(actor.id, 'stock_batch.updated', 'StockBatch', id, { lot: batch.lot, expiresOn: batch.expiresOn, remaining: batch.remaining, was: body.seen })
  }
  return reply({ ok: true })
})
export const DELETE = route(async req => {
  const actor = await requirePermission('inventory.manage')
  const batch = await deleteBatch(String((await req.json() as Record<string, unknown>).id ?? ''))
  await audit(actor.id, 'stock_batch.deleted', 'StockBatch', batch.id, { lot: batch.lot, expiresOn: batch.expiresOn, quantity: batch.receivedQty, remaining: batch.remaining, productId: batch.productId })
  return reply({ ok: true })
})
