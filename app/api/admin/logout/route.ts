import { reply, route } from '@/lib/api'
import { clearTicket } from '@/lib/session'

export const POST = route(async () => {
  await clearTicket('session', 'two-step', 'enroll', 'choose', 'reauth')
  return reply({ ok: true })
})
