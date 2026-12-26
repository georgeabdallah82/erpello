import { reply, route } from '@/lib/api'
import { clearTicket } from '@/lib/session'

// Out of the client's company, back to the list. It only forgets the ticket in this browser.
export const POST = route(async () => {
  await clearTicket('op-company')
  return reply({ ok: true })
})
