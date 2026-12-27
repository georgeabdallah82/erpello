import { route } from '@/lib/api'
import { throughLink } from '@/lib/company/link'
import { PAYMENT_REF } from '@/lib/gateway'
import { settlePayment } from '@/lib/online-payments'

// Where the card gateway sends the customer back. Coming back proves nothing: the gateway is asked, and the invoice's own page then
// says how it went. It is asked even when the link was turned off meanwhile, so money that was taken is never missed.
export const GET = route(async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
  const { token } = await params, ref = new URL(req.url).searchParams.get('ref') ?? '', good = PAYMENT_REF.test(ref)
  if (good) await throughLink(token, ['invoice'], to => settlePayment(ref, 'back', to.id)).catch(e => console.error('[pay] not checked on the way back', ref, e instanceof Error ? e.message : ''))
  // Relative: back to the address they came from.
  return new Response(null, { status: 303, headers: { Location: `/l/${encodeURIComponent(token)}${good ? `?ref=${ref}` : ''}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
})
