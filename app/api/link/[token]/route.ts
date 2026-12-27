import { errorReply, refuseOver, reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { throughLink } from '@/lib/company/link'
import { countTry } from '@/lib/control/limits'
import { linkOpens } from '@/lib/links-server'
import { startCardPayment } from '@/lib/online-payments'
import { acceptQuote, deliveryArrived, deliveryBack, endOrder } from '@/lib/orders-server'
import { MAX_AMOUNT } from '@/lib/payables'
import { text } from '@/lib/receivables-server'
import { clientIp, originOf } from '@/lib/request-ip'
import { userError } from '@/lib/user-error'

type Params = { params: Promise<{ token: string }> }
const idOf = (raw: unknown) => String(raw ?? '').slice(0, 64)
// What a customer or a driver does on their private link. The link decides the company and the one record it is for.
export const POST = route(async (req, { params }: Params) => {
  try {
    const { token } = await params, body = await req.json() as Record<string, unknown>
    refuseOver(await countTry(`link:${clientIp(req.headers)}`, 60, 10 * 60_000))
    const done = await throughLink(token, ['invoice', 'quote', 'driver'], async to => {
      if (!(await linkOpens(to))) return null
      const what = `${to.kind}:${String(body.action)}`
      if (what === 'invoice:pay') return startCardPayment(to.id, originOf(req), token)
      if (what === 'quote:accept' || what === 'quote:decline') {
        const seen = { version: body.version, by: text(body.by, 80) }
        if (seen.by.length < 2) throw userError('link.err.name')
        if (what === 'quote:accept') {
          const { quote, order, again } = await acceptQuote(null, to.id, seen)
          if (!again) await audit(null, 'quote.accepted_online', 'SalesOrder', to.id, { number: quote.number, order: order.number, total: order.total, reason: seen.by })
        } else {
          const quote = await endOrder(null, 'QUOTE', to.id, body.reason, true, seen), why = text(body.reason, 200)
          await audit(null, 'quote.declined_online', 'SalesOrder', to.id, { number: quote.number, reason: why ? `${seen.by}: ${why}` : seen.by })
        }
        return { ok: true }
      }
      if (what === 'driver:arrived') {
        const cash = Number(body.cash ?? 0)
        if (!Number.isInteger(cash) || cash < 0 || cash > MAX_AMOUNT) throw userError('bills.err.amount')
        const { delivery, invoice, again } = await deliveryArrived(null, idOf(body.id), {}, { id: to.id, cash })
        if (!again) { await audit(null, 'delivery.arrived_driver', 'SalesDelivery', delivery.id, { number: delivery.number, invoice: invoice.number, cash }); await audit(null, 'invoice.created', 'CustomerInvoice', invoice.id, { number: invoice.number, total: invoice.total, vatAmount: invoice.vatAmount }) }
        return { ok: true }
      }
      if (what === 'driver:back') {
        const delivery = await deliveryBack(null, idOf(body.id), body.reason, to.id)
        await audit(null, 'delivery.back_driver', 'SalesDelivery', delivery.id, { number: delivery.number, reason: delivery.problem })
        return { ok: true }
      }
      throw userError('error.invalid')
    })
    if (!done) throw userError('link.err.gone', 404)
    return reply(done)
  } catch (e) { return errorReply(e, new URL(req.url).searchParams.get('lang')) }
})
