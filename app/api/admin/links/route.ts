import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { LINK_PART } from '@/lib/company/link'
import { requireFeature, requirePermission } from '@/lib/auth'
import { MAY_SHARE, SHARED, SHARED_ENTITY, changeLink } from '@/lib/links-server'
import { userError } from '@/lib/user-error'

// A record's private link: turned off, on again, or a new one in place of the old.
export const PATCH = route(async req => {
  const body = await req.json() as Record<string, unknown>, kind = SHARED.find(k => k === body.kind)
  if (!kind) throw userError('error.invalid')
  const actor = await requirePermission(MAY_SHARE[kind])
  if (LINK_PART[kind]) requireFeature(actor, LINK_PART[kind])
  const { name, ...link } = await changeLink(kind, String(body.id ?? ''), body.action)
  await audit(actor.id, `link.${body.action}`, SHARED_ENTITY[kind], link.id, { number: name })
  return reply(link)
})
