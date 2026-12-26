import { reply, route } from '@/lib/api'
import { clearTicket } from '@/lib/session'

export const POST = route(async () => {
  await clearTicket('op-session', 'op-two-step', 'op-enroll', 'op-reauth', 'op-company')
  return reply({ ok: true })
})
