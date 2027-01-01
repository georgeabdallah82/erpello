import { createHmac, timingSafeEqual } from 'node:crypto'
import { currentCompany, runAsCompany } from '@/lib/company/current'
import { closedFeatures, type FeatureId } from '@/lib/features'
import { activeCompany } from '@/lib/control/companies'

// Private links: a customer's invoice or quote, a driver's deliveries, the card gateway's messages. Nobody is signed in there, so
// the link itself says which company it is for, and carries a signature only this server can make. A link that was changed, or made
// up, is refused before anything is looked up. This is the one way in without a session (docs/decisions/025-links.md).
export type LinkKind = 'invoice' | 'quote' | 'driver' | 'gateway'
export type LinkTo = { kind: LinkKind; id: string; version: number }
// The part of Erpello a link belongs to (lib/features.ts). The gateway's messages are about payments already begun, so they always come in.
export const LINK_PART: Partial<Record<LinkKind, FeatureId>> = { invoice: 'invoices', quote: 'quotes', driver: 'drivers' }
const LETTER: Record<LinkKind, string> = { invoice: 'i', quote: 'q', driver: 'd', gateway: 'g' }, SIGNED = 32

function signature(body: string) {
  const secret = process.env.AUTH_SECRET || ''
  if (secret.length < 32) throw new Error('AUTH_SECRET is required (32 characters or more)')
  return createHmac('sha256', secret).update(`erpello-link:${body}`).digest('base64url').slice(0, SIGNED)
}
export function signLink(company: string, { kind, id, version }: LinkTo) {
  const body = Buffer.from([LETTER[kind], company, id, version].join('|')).toString('base64url')
  return body + signature(body)
}
export function readLink(token: unknown): (LinkTo & { company: string }) | null {
  if (typeof token !== 'string' || token.length <= SIGNED || token.length > 400 || !/^[\w-]+$/.test(token)) return null
  const body = token.slice(0, -SIGNED)
  if (!timingSafeEqual(Buffer.from(token.slice(-SIGNED)), Buffer.from(signature(body)))) return null
  const [letter, company, id, version] = Buffer.from(body, 'base64url').toString().split('|'), kind = (Object.keys(LETTER) as LinkKind[]).find(k => LETTER[k] === letter)
  return kind ? { kind, company, id, version: Number(version) } : null
}
// For the company the running code works for.
export const linkToken = async (to: LinkTo) => signLink((await currentCompany()).id, to)

// Runs `work` for the company a link was made by. Null: not a link of these kinds, or the company is closed or no longer sells here.
export async function throughLink<T>(token: unknown, kinds: LinkKind[], work: (to: LinkTo) => Promise<T>): Promise<T | null> {
  const to = readLink(token)
  if (!to || !kinds.includes(to.kind)) return null
  const company = await activeCompany(to.company)
  // A link stops with the part it belongs to, and works again when that is back.
  const closed = company ? closedFeatures(company) : [], part = LINK_PART[to.kind]
  return company?.modules.includes('selling') && !(part && closed.includes(part)) ? runAsCompany(company, () => work(to)) : null
}
