import { reply, route } from '@/lib/api'
import { requireOwnAccount } from '@/lib/auth'
import { openCompany } from '@/lib/sign-in'

// Switch to another company this person belongs to, without signing in again.
export const POST = route(async req => {
  const user = await requireOwnAccount()
  const body = await req.json() as { id?: unknown }
  await openCompany(user.access.identity.id, String(body.id ?? ''), user.access.issuedAt)
  return reply({ ok: true })
})
