import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requireFeature, requirePermission } from '@/lib/auth'
import { acceptQuote, confirmOrder, endOrder, holdAgain, saveOrder } from '@/lib/orders-server'
import { hasPermission } from '@/lib/permissions'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ id: string }> }
const kindOf = (raw: unknown) => { if (raw !== 'QUOTE' && raw !== 'ORDER') throw userError('error.invalid'); return raw }
export const PUT = route(async (req, { params }: Params) => {
  const actor = await requirePermission('orders.manage'), { id } = await params, body = await req.json() as Record<string, unknown>, kind = kindOf(body.kind)
  if (kind === 'QUOTE') requireFeature(actor, 'quotes')
  const { order, before } = await saveOrder(actor.id, kind, { ...body, anyway: body.anyway === true && hasPermission(actor, 'receivables.manage') }, id), lines = (rows: { description: string; quantity: number; unitPrice: number; discountBps: number }[]) => rows.map(l => [l.description, l.quantity, l.unitPrice, l.discountBps])
  await audit(actor.id, kind === 'QUOTE' ? 'quote.updated' : 'sales_order.updated', 'SalesOrder', id, { number: order.number, status: order.status, from: { total: before!.total, lines: lines(before!.lines) }, to: { total: order.total, lines: lines(order.lines) } })
  return reply({ id })
})
export const PATCH = route(async (req, { params }: Params) => {
  const actor = await requirePermission('orders.manage'), { id } = await params, body = await req.json() as Record<string, unknown>
  switch (body.action) {
    case 'confirm': {
      const order = await confirmOrder(actor.id, id, { ...body, anyway: body.anyway === true && hasPermission(actor, 'receivables.manage') })
      await audit(actor.id, 'sales_order.confirmed', 'SalesOrder', id, { number: order.number, total: order.total })
      return reply({ id })
    }
    case 'hold': {
      const order = await holdAgain(id)
      await audit(actor.id, 'sales_order.held', 'SalesOrder', id, { number: order.number })
      return reply({ id })
    }
    case 'accept': {
      requireFeature(actor, 'quotes')
      const { quote, order, again } = await acceptQuote(actor.id, id)
      if (!again) await audit(actor.id, 'quote.accepted', 'SalesOrder', id, { number: quote.number, order: order.number, total: order.total })
      return reply({ id: order.id })
    }
    case 'decline': case 'end': {
      const kind = body.action === 'decline' ? 'QUOTE' : kindOf(body.kind)
      if (kind === 'QUOTE') requireFeature(actor, 'quotes')
      const order = await endOrder(actor.id, kind, id, body.reason, body.action === 'decline')
      await audit(actor.id, kind === 'QUOTE' ? 'quote.ended' : 'sales_order.ended', 'SalesOrder', id, { number: order.number, status: order.status, reason: String(body.reason ?? '').trim().slice(0, 200) })
      return reply({ id })
    }
    default: throw userError('error.invalid')
  }
})
