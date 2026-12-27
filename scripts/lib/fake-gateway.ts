import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

// A stand-in for Areeba's card gateway, on this machine only, for the automatic checks. Nothing here ever talks to the real one.
type Order = { amount: number; currency: string; back: string; notify?: string; status?: string; captured?: number }
export type FakeGateway = { url: string; orders: Map<string, Order>; accounts: Record<string, string>; down: boolean; asked: number; close(): Promise<void> }
const bodyOf = async (req: IncomingMessage) => { let s = ''; for await (const part of req) s += part; return s ? JSON.parse(s) : {} }
export async function fakeGateway(accounts: Record<string, string>): Promise<FakeGateway> {
  const orders = new Map<string, Order>(), sessions = new Map<string, string>(), me = { orders, accounts, down: false, asked: 0 } as FakeGateway
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://x'), json = (status: number, body: object) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    // What its real script does: goes to the secure page of the session it was given.
    if (url.pathname.endsWith('/checkout.min.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(`window.Checkout={configure(o){this.id=o.session.id},showPaymentPage(){location.href='${me.url}/card/'+this.id}}`) }
    const card = url.pathname.match(/^\/card\/([\w-]+)(\/pay|\/no)?$/)
    if (card) {
      const ref = sessions.get(card[1])!, o = orders.get(ref)!
      if (!card[2]) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<h1>Secure page</h1><p>${o.currency} ${o.amount.toFixed(2)}</p><a href="/card/${card[1]}/pay">Pay</a> <a href="/card/${card[1]}/no">Refuse</a>`) }
      if (card[2] === '/pay') { o.status = 'CAPTURED'; o.captured = o.amount } else o.status = 'FAILED'
      res.writeHead(302, { location: `${o.back}&resultIndicator=whatever` }); return res.end()
    }
    const [, merchant, rest] = url.pathname.match(/^\/api\/rest\/version\/\d+\/merchant\/([^/]+)\/(.+)$/) ?? []
    me.asked++
    if (me.down) return json(503, {})
    if (!merchant || !(merchant in accounts) || req.headers.authorization !== `Basic ${Buffer.from(`merchant.${merchant}:${accounts[merchant]}`).toString('base64')}`) return json(401, { result: 'ERROR', error: { cause: 'INVALID_REQUEST', explanation: 'Invalid credentials.' } })
    if (rest === 'session') {
      const b = await bodyOf(req), session = `SESSION${sessions.size + 1}-${Date.now()}`
      orders.set(b.order.id, { amount: Number(b.order.amount), currency: b.order.currency, back: b.interaction.returnUrl, notify: b.order.notificationUrl }); sessions.set(session, b.order.id)
      return json(201, { result: 'SUCCESS', session: { id: session }, successIndicator: 'abc' })
    }
    const o = orders.get(decodeURIComponent(rest.replace(/^order\//, '')))
    return o?.status ? json(200, { result: 'SUCCESS', status: o.status, amount: o.amount, currency: o.currency, totalCapturedAmount: o.captured ?? 0, totalAuthorizedAmount: o.amount }) : json(400, { result: 'ERROR', error: { cause: 'INVALID_REQUEST', explanation: 'Unable to find order' } })
  })
  await new Promise<void>(done => server.listen(0, 'localhost', done))
  me.url = `http://localhost:${(server.address() as AddressInfo).port}`
  me.close = () => new Promise(done => { server.closeAllConnections(); server.close(() => done()) })
  return me
}
