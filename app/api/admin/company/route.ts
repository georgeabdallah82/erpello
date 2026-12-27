import { reply, route } from '@/lib/api'
import { audit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { COUNTRIES, getCompanyProfile, validTimeZone } from '@/lib/company/profile'
import { renameCompany } from '@/lib/control/companies'
import { validEmail } from '@/lib/control/people'
import { isLocale } from '@/lib/i18n'
import { db } from '@/lib/prisma'
import { userError } from '@/lib/user-error'
import { MAX_VAT } from '@/lib/vat'

const TEXT = { nameAr: 120, legalName: 160, vatNumber: 40, phone: 40, email: 254, address: 400, addressAr: 400, invoiceNote: 400 } as const

export const PATCH = route(async req => {
  const actor = await requirePermission('settings.manage')
  const body = await req.json() as Record<string, unknown>
  const before = await getCompanyProfile()
  const name = String(body.name ?? '').trim().slice(0, 120), country = String(body.country ?? ''), timeZone = String(body.timeZone ?? '')
  if (!name) throw userError('company.nameRequired')
  if (!COUNTRIES.includes(country)) throw userError('company.countryInvalid')
  if (!validTimeZone(timeZone)) throw userError('company.timeZoneInvalid')
  const text = Object.fromEntries(Object.entries(TEXT).map(([key, max]) => [key, String(body[key] ?? '').trim().slice(0, max) || null])) as Record<keyof typeof TEXT, string | null>
  if (text.email && !validEmail(text.email)) throw userError('company.emailInvalid')
  const vatBps = body.vatBps === undefined ? before.vatBps : body.vatBps as number
  if (!Number.isInteger(vatBps) || vatBps < 0 || vatBps > MAX_VAT) throw userError('company.vat.err')
  // The currency is not read from the request: books are in USD at launch, and the database refuses anything else.
  const after = await db.companyProfile.update({ where: { id: 1 }, data: { name, country, timeZone, ...text, vatBps, pricesWithVat: body.pricesWithVat === undefined ? before.pricesWithVat : body.pricesWithVat === true, language: isLocale(body.language) ? body.language : before.language } })
  if (after.name !== before.name) await renameCompany(actor.access.company.id, after.name)
  const changed = Object.keys(after).filter(k => k !== 'updatedAt' && after[k as keyof typeof after] !== before[k as keyof typeof before])
  if (changed.length) await audit(actor.id, 'company.updated', 'CompanyProfile', '1', { changed })
  return reply({ ok: true })
})
