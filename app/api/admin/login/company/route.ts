import { reply, route } from '@/lib/api'
import { pendingIdentity } from '@/lib/pending'
import { openCompany } from '@/lib/sign-in'

// Someone who belongs to several companies picks one. The choice only counts if they belong to it (openCompany).
export const POST = route(async req => {
  const body = await req.json() as { id?: unknown }
  const identity = await pendingIdentity('choose')
  await openCompany(identity.id, String(body.id ?? ''))
  return reply({ ok: true })
})
