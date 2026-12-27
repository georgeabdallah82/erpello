import { currentCompany } from '@/lib/company/current'
import { linkToken } from '@/lib/company/link'
import { gatewayOrderFrom, type GatewayOrder } from '@/lib/gateway'
import { db } from '@/lib/prisma'
import { open, seal } from '@/lib/seal'
import { userError } from '@/lib/user-error'

// A company's own account with Areeba (docs/decisions/025-links.md). Its password and notification secret are encrypted, for this
// company alone, and never sent back to a page.
export type Gateway = { merchantId: string; merchantName: string; password: string; secret: string | null; active: boolean }
const HOST = 'https://epayment.areeba.com', VERSION = '78', WAIT = 10_000
// Another address only on this machine: the automatic checks have a stand-in for the gateway there.
const host = () => { const other = process.env.AREEBA_URL ?? ''; return /^http:\/\/localhost:\d+$/.test(other) ? other : HOST }

export async function gateway(): Promise<Gateway | null> {
  const row = await db.paymentGateway.findUnique({ where: { id: 1 } })
  if (!row) return null
  const { id: company } = await currentCompany(), [password, secret] = await Promise.all([open('payment-gateway', company, row.password), row.secret ? open('payment-gateway', company, row.secret) : null])
  if (!password) throw new Error('The card gateway password cannot be opened. Was DATA_ENCRYPTION_KEY changed?')
  return { merchantId: row.merchantId, merchantName: row.merchantName, password, secret, active: row.active }
}
export async function gatewaySettings() {
  const row = await db.paymentGateway.findUnique({ where: { id: 1 } })
  return { merchantId: row?.merchantId ?? '', merchantName: row?.merchantName ?? '', active: row?.active ?? false, hasPassword: !!row, hasSecret: !!row?.secret, notify: `/api/pay/areeba/${await linkToken({ kind: 'gateway', id: 'areeba', version: 0 })}` }
}
// `body`: a change; without one it asks. Null: the gateway knows nothing by that name.
async function ask(g: Pick<Gateway, 'merchantId' | 'password'>, path: string, body?: object): Promise<Record<string, any> | null> {
  const answer = await fetch(`${host()}/api/rest/version/${VERSION}/merchant/${encodeURIComponent(g.merchantId)}/${path}`, {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(WAIT), headers: { authorization: `Basic ${Buffer.from(`merchant.${g.merchantId}:${g.password}`).toString('base64')}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
  }).catch(e => { console.error('[gateway] not reached', e instanceof Error ? e.name : ''); throw userError('gateway.err.reach', 502) })
  if (answer.status === 401 || answer.status === 403) throw userError('gateway.err.refused', 409)
  const said = await answer.json().catch(() => null) as Record<string, any> | null
  if (!body && (answer.status === 404 || answer.status === 400)) return null
  if (!answer.ok || !said || said.result === 'ERROR') { console.error('[gateway] refused', answer.status, String(said?.error?.cause ?? ''), String(said?.error?.explanation ?? '').slice(0, 200)); throw userError('gateway.err.reach', 502) }
  return said
}
export async function gatewayOrder(g: Gateway, ref: string): Promise<GatewayOrder | null> { const said = await ask(g, `order/${encodeURIComponent(ref)}`); return said && gatewayOrderFrom(said) }
// Its own secure page, where the card is typed. No card number ever reaches Erpello.
export async function openCheckout(g: Gateway, p: { ref: string; amount: number; currency: string; description: string; origin: string; back: string }) {
  const notify = g.secret ? { notificationUrl: `${p.origin}${(await gatewaySettings()).notify}` } : {}
  const said = await ask(g, 'session', { apiOperation: 'INITIATE_CHECKOUT', checkoutMode: 'WEBSITE', interaction: { operation: 'PURCHASE', merchant: { name: g.merchantName, url: p.origin }, returnUrl: `${p.origin}${p.back}` }, order: { id: p.ref, amount: (p.amount / 100).toFixed(2), currency: p.currency, description: p.description, ...notify } }), session = said?.session?.id
  if (typeof session !== 'string' || !session) throw userError('gateway.err.reach', 502)
  return { merchant: g.merchantId, session, script: `${host()}/static/checkout/checkout.min.js` }
}

const words = (raw: unknown, max: number) => String(raw ?? '').trim().slice(0, max)
// A blank password or secret keeps the one there is. The gateway is asked first, so details it refuses are not saved.
export async function saveGateway(input: Record<string, unknown>) {
  const now = await gateway(), merchantId = words(input.merchantId, 40), merchantName = words(input.merchantName, 40), password = words(input.password, 200), secret = words(input.secret, 200), active = input.active === true
  if (!/^[\w-]{3,40}$/.test(merchantId)) throw userError('gateway.err.merchant')
  if (!merchantName) throw userError('gateway.err.name')
  const same = now?.merchantId === merchantId
  if (!password && !same) throw userError('gateway.err.password')
  const next = { merchantId, merchantName, password: password || now!.password, secret: secret || (same ? now!.secret : null), active }
  await ask(next, 'order/ERPELLO-CHECK')
  const { id: company } = await currentCompany(), row = { ...next, password: await seal('payment-gateway', company, next.password), secret: next.secret && await seal('payment-gateway', company, next.secret) }
  await db.paymentGateway.upsert({ where: { id: 1 }, create: { id: 1, ...row }, update: row })
  return { merchantId, merchantName, active, newPassword: !!password, newSecret: !!secret }
}
