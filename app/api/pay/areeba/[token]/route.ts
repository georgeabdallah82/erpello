import { timingSafeEqual } from 'node:crypto'
import { refuseOver, reply, route } from '@/lib/api'
import { throughLink } from '@/lib/company/link'
import { countTry } from '@/lib/control/limits'
import { gateway } from '@/lib/gateway-server'
import { settlePayment } from '@/lib/online-payments'
import { clientIp } from '@/lib/request-ip'

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }
// The card gateway's messages, each company at its own address and with its own secret. A message only says "look at this payment":
// what was paid is always asked of the gateway itself.
export const POST = route(async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
  refuseOver(await countTry(`gateway:${clientIp(req.headers)}`, 300, 10 * 60_000))
  const raw = (await req.text()).slice(0, 131_072)
  const done = await throughLink((await params).token, ['gateway'], async () => {
    const secret = (await gateway())?.secret
    if (!secret || !same(req.headers.get('x-notification-secret') ?? '', secret)) return false
    const said = (() => { try { return JSON.parse(raw) } catch { return null } })() as { order?: { id?: unknown } } | null
    await settlePayment(said?.order?.id, 'message')
    return true
  })
  return done ? reply({ ok: true }) : reply({ error: 'Unauthorized' }, 401)
})
