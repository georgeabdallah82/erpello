import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireFeature, requirePermission } from '@/lib/auth'
import { createInvoice, linePrices } from '@/lib/receivables-server'
import { readUnit } from '@/lib/stock'

// What a customer pays for some items: ?customer, and ?item=product:variant for each.
export const GET = route(async req => {
  await requirePermission('receivables.manage')
  const query = new URL(req.url).searchParams
  return reply({ items: await linePrices(query.get('customer') ?? '', query.getAll('item').slice(0, 200).map(x => { const [productId, variantId] = x.split(':'); return readUnit({ productId, variantId }) })) })
})
export const POST = route(async req => {
  const actor = await requirePermission('receivables.manage')
  const body = await req.json() as Record<string, unknown>
  if (body.kind === 'DEBIT_NOTE') requireFeature(actor, 'debitNotes')
  const { invoice, again } = await createInvoice(actor.id, body)
  if (!again) await audit(actor.id, invoice.kind === 'DEBIT_NOTE' ? 'debit_note.created' : 'invoice.created', 'CustomerInvoice', invoice.id, { number: invoice.number, total: invoice.total, vatAmount: invoice.vatAmount })
  return reply({ id: invoice.id })
})
