import { Prisma } from '@prisma/client'
import { getCompanyProfile } from '@/lib/company/profile'
import { LANGUAGE_NAMES, LOCALES, isLocale, type Locale, type MessageKey, type Translate } from '@/lib/i18n'
import { ar } from '@/lib/i18n/ar'
import { en } from '@/lib/i18n/en'
import { internationalPhone } from '@/lib/phone'
import { cellOf, columnAt, type SheetProblem } from '@/lib/price-sheet'
import { db } from '@/lib/prisma'
import { fold } from '@/lib/product-sheet'
import { TIMES, nextNumber, type Tx } from '@/lib/stock'
import type { Table } from '@/lib/table-file'
import { sellerOf } from '@/lib/salespeople-server'
import { userError } from '@/lib/user-error'
import { buildXlsx, type Cell } from '@/lib/xlsx'

// Who the company sells to (docs/decisions/019-customers.md).
export const MAX_GROUPS = 20, MAX_ADDRESSES = 50, MAX_CUSTOMERS = 5000
type Input = { code: string | null; name: string; contact: string | null; phone: string | null; phoneKey: string | null; email: string | null; vatNumber: string | null; language: Locale; notes: string | null; active: boolean; priceListId: string | null; salespersonId: string | null; groups: string[] }
const words = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim() || null
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
function readGroups(raw: unknown): string[] {
  const seen = new Map<string, string>()
  for (const g of Array.isArray(raw) ? raw : []) { const v = words(g, 60); if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v) }
  return [...seen.values()]
}
export function readCustomer(raw: unknown, country: string): Input {
  const x = (raw ?? {}) as Record<string, unknown>, name = words(x.name, 160), email = words(x.email, 200), phone = words(x.phone, 40), groups = readGroups(x.groups)
  if (!name) throw userError('customers.err.name')
  if (email && !EMAIL.test(email)) throw userError('suppliers.err.email')
  if (groups.length > MAX_GROUPS) throw userError('customers.err.groups', 400, undefined, { max: MAX_GROUPS })
  return { code: words(x.code, 30), name, contact: words(x.contact, 120), phone, phoneKey: internationalPhone(phone, country) || null, email, vatNumber: words(x.vatNumber, 60), language: isLocale(x.language) ? x.language : 'en', notes: String(x.notes ?? '').trim().slice(0, 1000) || null, active: x.active !== false, priceListId: String(x.priceListId ?? '') || null, salespersonId: String(x.salespersonId ?? '') || null, groups }
}
export const companyCountry = async () => (await getCompanyProfile()).country

// The groups by name, making the ones that are new. The same name written another way is the same group.
async function groupIds(tx: Tx, names: string[]): Promise<Map<string, string>> {
  if (!names.length) return new Map()
  const list = JSON.stringify(names.map(value => ({ id: crypto.randomUUID(), value })))
  await tx.$executeRaw`INSERT INTO "CustomerTag" ("id", "value") SELECT x.id, x.value FROM jsonb_to_recordset(${list}::jsonb) AS x(id text, value text) ORDER BY lower(x.value) ON CONFLICT DO NOTHING`
  const rows = await tx.$queryRaw<{ id: string; key: string }[]>`SELECT "id", lower("value") AS key FROM "CustomerTag" WHERE lower("value") IN (SELECT lower(x.value) FROM jsonb_to_recordset(${list}::jsonb) AS x(value text))`
  return new Map(rows.map(r => [r.key, r.id]))
}
async function putInGroups(tx: Tx, customerId: string, names: string[]) {
  const ids = [...(await groupIds(tx, names)).values()]
  await tx.customerTagMember.deleteMany({ where: { customerId, tagId: { notIn: ids } } })
  if (ids.length) await tx.customerTagMember.createMany({ data: ids.map(tagId => ({ tagId, customerId })), skipDuplicates: true })
}
async function freeCode(tx: Tx): Promise<string> {
  for (;;) { const code = await nextNumber(tx, 'customer', 'C'); if (!(await tx.$queryRaw<unknown[]>`SELECT 1 FROM "Customer" WHERE lower("code") = lower(${code})`).length) return code }
}
// Someone else with the same phone or email is most often the same customer typed twice, so it is asked about once.
async function sameAs(tx: Tx, input: Input, id: string) {
  const [other] = await tx.$queryRaw<{ name: string; code: string }[]>`SELECT "name", "code" FROM "Customer" WHERE "id" <> ${id} AND (("phoneKey" = ${input.phoneKey}) OR lower("email") = lower(${input.email})) ORDER BY "createdAt", "id" LIMIT 1`
  if (other) throw userError('customers.err.same', 409, 'SAME', other)
}
const refuse = (e: unknown, code: string | null): never => {
  const what = e instanceof Prisma.PrismaClientKnownRequestError ? e.code : ''
  throw what === 'P2002' ? userError('customers.err.code', 409, undefined, { code: code ?? '' }) : what === 'P2003' ? userError('lists.err.gone', 404) : e
}
async function held(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT 1 AS ok FROM "Customer" WHERE "id" = ${id} FOR UPDATE`
  return await tx.customer.findUnique({ where: { id }, include: { groups: { select: { tag: { select: { value: true } } } } } }) ?? (() => { throw userError('customers.err.gone', 404) })()
}
// What the person may decide: a group can bring a price list, so both have a permission of their own.
export type May = { groups: boolean; lists: boolean }
const sameGroups = (a: string[], b: string[]) => a.length === b.length && a.every(x => b.some(y => y.toLowerCase() === x.toLowerCase()))
function allowed(may: May, input: Input, before: { priceListId: string | null; groups: string[] }) {
  if ((!may.groups && !sameGroups(input.groups, before.groups)) || (!may.lists && input.priceListId !== before.priceListId)) throw new Error('FORBIDDEN')
}
export const createCustomer = (input: Input, may: May, anyway = false) => db.$transaction(async tx => {
  allowed(may, input, { priceListId: null, groups: [] })
  await sellerOf(tx, input.salespersonId)
  if (!anyway) await sameAs(tx, input, '')
  const { groups, ...data } = input, customer = await tx.customer.create({ data: { ...data, code: input.code ?? await freeCode(tx) } })
  await putInGroups(tx, customer.id, groups)
  return customer
}, TIMES).catch(e => refuse(e, input.code))
export const updateCustomer = (id: string, input: Input, may: May, anyway = false) => db.$transaction(async tx => {
  const { groups: had, ...before } = await held(tx, id), was = had.map(g => g.tag.value)
  allowed(may, input, { priceListId: before.priceListId, groups: was })
  await sellerOf(tx, input.salespersonId, before.salespersonId)
  // Asked only when the phone or email is a new one.
  if (!anyway && (input.phoneKey !== before.phoneKey || input.email?.toLowerCase() !== before.email?.toLowerCase())) await sameAs(tx, { ...input, phoneKey: input.phoneKey === before.phoneKey ? null : input.phoneKey, email: input.email?.toLowerCase() === before.email?.toLowerCase() ? null : input.email }, id)
  const { groups, ...data } = input, now = await tx.customer.update({ where: { id }, data: { ...data, code: input.code ?? before.code } })
  if (!sameGroups(groups, was)) await putInGroups(tx, id, groups)
  const changed = (['code', 'name', 'contact', 'phone', 'email', 'vatNumber', 'language', 'notes', 'active', 'priceListId', 'salespersonId'] as const).filter(k => before[k] !== now[k])
  return { customer: now, changed: [...changed, ...(sameGroups(groups, was) ? [] : ['groups'])] }
}, TIMES).catch(e => refuse(e, input.code))
// Only one with no history: the database holds on to any other, and it can be turned off.
export const deleteCustomer = (id: string) => db.$transaction(async tx => {
  const { name, code } = await held(tx, id)
  await tx.customer.delete({ where: { id } })
  return { name, code }
}, TIMES).catch(e => { throw e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003' ? userError('customers.err.used', 409) : e })

// ---- Addresses ----
export function readAddress(raw: unknown, country: string) {
  const x = (raw ?? {}) as Record<string, unknown>, line1 = words(x.line1, 200), city = words(x.city, 80)
  if (!line1 || !city) throw userError('customers.err.address')
  return { label: words(x.label, 60), name: words(x.name, 120), line1, line2: words(x.line2, 200), city, region: words(x.region, 80), country: words(x.country, 60) ?? country, phone: words(x.phone, 40), notes: words(x.notes, 300), isDefault: x.isDefault === true }
}
// The first one is the usual one, and there is always one while there are any.
export const saveAddress = (customerId: string, id: string, input: ReturnType<typeof readAddress>) => db.$transaction(async tx => {
  const { name } = await held(tx, customerId), all = await tx.address.findMany({ where: { customerId } }), before = all.find(a => a.id === id)
  if (id && !before) throw userError('customers.err.addressGone', 404)
  if (!id && all.length >= MAX_ADDRESSES) throw userError('customers.err.addresses', 400, undefined, { max: MAX_ADDRESSES })
  const isDefault = input.isDefault || !all.some(a => a.isDefault && a.id !== id)
  if (isDefault) await tx.address.updateMany({ where: { customerId, isDefault: true }, data: { isDefault: false } })
  const address = before ? await tx.address.update({ where: { id }, data: { ...input, isDefault } }) : await tx.address.create({ data: { ...input, isDefault, customerId } })
  return { customer: name, address }
}, TIMES)
export const deleteAddress = (customerId: string, id: string) => db.$transaction(async tx => {
  const { name } = await held(tx, customerId), address = await tx.address.findFirst({ where: { id, customerId } })
  if (!address) throw userError('customers.err.addressGone', 404)
  await tx.address.delete({ where: { id } })
  const next = address.isDefault ? await tx.address.findFirst({ where: { customerId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }) : null
  if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } })
  return { customer: name, address }
}, TIMES)

// ---- Reading ----
// A phone is found by its digits, however it is typed: 03/123 456, +961 3 123456.
const digitsOf = (q: string) => (/^[\d\s+()/.-]+$/.test(q) ? q.replace(/\D/g, '').replace(/^0+/, '') : '')
type Filter = { q: string; groupId?: string; off?: boolean }
function matching({ q, groupId, off }: Filter) {
  const digits = digitsOf(q), has = { contains: q, mode: 'insensitive' as const }
  return { ...(off === undefined ? {} : { active: !off }), ...(groupId ? { groups: { some: { tagId: groupId } } } : {}), ...(q ? { OR: [{ name: has }, { code: has }, { contact: has }, { email: has }, { vatNumber: has }, { phone: has }, ...(digits.length >= 3 ? [{ phoneKey: { contains: digits } }] : [])] } : {}) } satisfies Prisma.CustomerWhereInput
}
const FULL = { groups: { select: { tag: { select: { id: true, value: true } } }, orderBy: { tag: { value: 'asc' } } }, priceList: { select: { id: true, name: true } }, salesperson: { select: { id: true, name: true } }, addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] } } satisfies Prisma.CustomerInclude
export async function customerList(input: Filter & { page: number; size: number }) {
  const where = matching(input), total = await db.customer.count({ where }), pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.customer.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }, { id: 'asc' }], skip: (page - 1) * input.size, take: input.size, include: { ...FULL, addresses: { where: { isDefault: true }, select: { city: true } } } })
  return { rows, total, page, pages }
}
export const loadCustomer = (id: string) => db.customer.findUnique({ where: { id }, include: FULL })
export const customerGroups = () => db.customerTag.findMany({ select: { id: true, value: true, _count: { select: { customers: true } } }, orderBy: { value: 'asc' } })

// ---- With a spreadsheet ----
const COLUMNS = { code: 'customers.code', name: 'common.name', contact: 'customers.contact', phone: 'common.phone', email: 'common.email', vatNumber: 'company.vatNumber', groups: 'customers.groups', language: 'customers.language', line1: 'company.address', city: 'customers.city', notes: 'suppliers.notes', active: 'locations.on' } as const satisfies Record<string, MessageKey>
type Column = keyof typeof COLUMNS
const NAMES = Object.keys(COLUMNS) as Column[]
export async function customerSheet(filter: Filter, t: Translate) {
  const rows = await db.customer.findMany({ where: matching(filter), include: FULL, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MAX_CUSTOMERS + 1 })
  if (rows.length > MAX_CUSTOMERS) throw userError('customers.err.tooMany', 400, undefined, { max: MAX_CUSTOMERS })
  const file = await buildXlsx([{ name: t('page.customers'), rows: [NAMES.map(c => t(COLUMNS[c])), ...rows.map((r): Cell[] => { const a = r.addresses.find(x => x.isDefault); return [r.code, r.name, r.contact, r.phone, r.email, r.vatNumber, r.groups.map(g => g.tag.value).join(', '), LANGUAGE_NAMES[isLocale(r.language) ? r.language : 'en'], a?.line1 ?? null, a?.city ?? null, r.notes, t(r.active ? 'common.yes' : 'common.no')] })], widths: [12, 30, 22, 18, 28, 18, 24, 12, 36, 18, 30, 10], textColumns: [0, 3, 5] }])
  return { file, count: rows.length }
}
type Change = { id: string; line: number; isNew: boolean; code: string | null; data: Omit<Input, 'code' | 'groups' | 'priceListId' | 'salespersonId'>; groups: string[] | null; line1: string; city: string }
export type ImportResult = { done: { added: number; changed: number; same: number } | null; problems: SheetProblem[]; hasGroups: boolean }
// A row with the code of a customer changes them, any other adds one. Columns that aren't in the file, and empty cells, change
// nothing. One wrong row stops the whole file, and each is named.
export async function importCustomers(table: Table, may: May): Promise<ImportResult> {
  const at = Object.fromEntries(NAMES.map(c => [c, columnAt(table, COLUMNS[c])])) as Record<Column, number>
  if (at.name < 0) throw userError('customers.err.columns')
  if (table.rows.length > MAX_CUSTOMERS) throw userError('customers.err.tooMany', 400, undefined, { max: MAX_CUSTOMERS })
  const rows = table.rows.map(r => ({ line: r.line, ...Object.fromEntries(NAMES.map(c => [c, cellOf(r.cells, at[c])])) as Record<Column, string> })), hasGroups = rows.some(r => r.groups), country = await companyCountry()
  if (hasGroups && !may.groups) throw new Error('FORBIDDEN')
  return db.$transaction(async tx => {
    // One file at a time, so two people with the same file don't add everyone twice.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('customers.import'))::text AS ok`
    const codes = JSON.stringify(rows.map(r => r.code.toLowerCase()).filter(Boolean)), problems: SheetProblem[] = [], changes: Change[] = [], seen = new Set<string>(), phones = new Map<string, number>()
    const ids = (await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Customer" WHERE lower("code") IN (SELECT jsonb_array_elements_text(${codes}::jsonb)) ORDER BY "id" FOR UPDATE`).map(r => r.id)
    const known = new Map((await tx.customer.findMany({ where: { id: { in: ids } }, include: FULL })).map(c => [c.code.toLowerCase(), c]))
    for (const r of rows) {
      const bad = (key: MessageKey, vars?: SheetProblem['vars']) => { problems.push({ line: r.line, key, vars }) }, before = r.code ? known.get(r.code.toLowerCase()) : undefined
      if (r.code) { if (seen.has(r.code.toLowerCase())) { bad('customers.err.codeTwice', { code: r.code }); continue } seen.add(r.code.toLowerCase()) }
      if (!before && !r.name) { bad('customers.err.name'); continue }
      if (r.email && !EMAIL.test(r.email)) { bad('suppliers.err.email'); continue }
      const language = r.language ? LOCALES.find(l => fold(r.language) === l || fold(r.language) === fold(LANGUAGE_NAMES[l])) : isLocale(before?.language) ? before.language : 'en'
      if (!language) { bad('customers.err.language', { value: r.language.slice(0, 40) }); continue }
      const yes = !r.active || [en, ar].some(m => fold(m['common.yes']) === fold(r.active)), no = [en, ar].some(m => fold(m['common.no']) === fold(r.active))
      if (r.active && !yes && !no) { bad('customers.err.yesNo', { value: r.active.slice(0, 40) }); continue }
      const usual = before?.addresses.find(a => a.isDefault)
      if (!usual && !!r.line1 !== !!r.city) { bad('customers.err.address'); continue }
      const groups = r.groups ? readGroups(r.groups.split(/[,;\u060C]/)) : null
      if (groups && groups.length > MAX_GROUPS) { bad('customers.err.groups', { max: MAX_GROUPS }); continue }
      const phone = words(r.phone, 40) ?? before?.phone ?? null, phoneKey = internationalPhone(phone, country) || null
      if (phoneKey && phoneKey !== before?.phoneKey) { if (phones.has(phoneKey)) { bad('customers.err.phoneTwice', { line: phones.get(phoneKey)! }); continue } phones.set(phoneKey, r.line) }
      changes.push({ id: before?.id ?? crypto.randomUUID(), line: r.line, isNew: !before, code: r.code || null, groups, line1: words(r.line1, 200) ?? '', city: words(r.city, 80) ?? '',
        data: { name: words(r.name, 160) ?? before!.name, contact: words(r.contact, 120) ?? before?.contact ?? null, phone, phoneKey, email: words(r.email, 200) ?? before?.email ?? null, vatNumber: words(r.vatNumber, 60) ?? before?.vatNumber ?? null, language, notes: r.notes.slice(0, 1000) || before?.notes || null, active: r.active ? yes : before?.active ?? true } })
    }
    // Someone who is already a customer, and whose code isn't in the row.
    const taken = new Map((await tx.customer.findMany({ where: { phoneKey: { in: [...phones.keys()] } }, select: { id: true, phoneKey: true, name: true, code: true } })).map(c => [c.phoneKey!, c]))
    for (const c of changes) { const other = c.data.phoneKey ? taken.get(c.data.phoneKey) : undefined; if (other && other.id !== c.id && phones.get(c.data.phoneKey!) === c.line) problems.push({ line: c.line, key: 'customers.err.already', vars: { name: other.name, code: other.code } }) }
    if (problems.length) return { done: null, problems: problems.sort((a, b) => a.line - b.line), hasGroups }

    const old = new Map([...known.values()].map(c => [c.id, c])), added = changes.filter(c => c.isNew)
    const waiting = added.filter(c => !c.code), used = new Set([...added.flatMap(c => c.code?.toLowerCase() ?? []), ...(waiting.length ? await tx.customer.findMany({ select: { code: true } }) : []).map(c => c.code.toLowerCase())])
    if (waiting.length) {
      let [{ value }] = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('customer', 0, now()) ON CONFLICT ("name") DO UPDATE SET "updatedAt" = now() RETURNING "value"`
      for (const c of waiting) { do c.code = `C-${String(++value).padStart(5, '0')}`; while (used.has(c.code.toLowerCase())) }
      await tx.counter.update({ where: { name: 'customer' }, data: { value } })
    }
    if (added.length) await tx.customer.createMany({ data: added.map(c => ({ id: c.id, code: c.code!, ...c.data })) })
    const fields = ['name', 'contact', 'phone', 'phoneKey', 'email', 'vatNumber', 'language', 'notes', 'active'] as const
    const moved = changes.filter(c => !c.isNew && fields.some(f => old.get(c.id)![f] !== c.data[f])), usual = (id: string) => old.get(id)?.addresses.find(a => a.isDefault)
    if (moved.length) await tx.$executeRaw`UPDATE "Customer" c SET "name" = x.name, "contact" = x.contact, "phone" = x.phone, "phoneKey" = x."phoneKey", "email" = x.email, "vatNumber" = x."vatNumber", "language" = x.language, "notes" = x.notes, "active" = x.active, "updatedAt" = ${new Date()}
      FROM jsonb_to_recordset(${JSON.stringify(moved.map(c => ({ id: c.id, ...c.data })))}::jsonb) AS x(id text, name text, contact text, phone text, "phoneKey" text, email text, "vatNumber" text, language text, notes text, active boolean) WHERE c."id" = x.id`
    const placed = changes.filter(c => (c.line1 || c.city) && !usual(c.id)), rehomed = changes.filter(c => { const a = usual(c.id); return a && ((c.line1 && c.line1 !== a.line1) || (c.city && c.city !== a.city)) })
    if (placed.length) await tx.address.createMany({ data: placed.map(c => ({ customerId: c.id, line1: c.line1, city: c.city, country, isDefault: true })) })
    if (rehomed.length) await tx.$executeRaw`UPDATE "Address" a SET "line1" = COALESCE(NULLIF(x.line1, ''), a."line1"), "city" = COALESCE(NULLIF(x.city, ''), a."city"), "updatedAt" = ${new Date()} FROM jsonb_to_recordset(${JSON.stringify(rehomed.map(c => ({ id: c.id, line1: c.line1, city: c.city })))}::jsonb) AS x(id text, line1 text, city text) WHERE a."customerId" = x.id AND a."isDefault"`
    const grouped = changes.filter(c => c.groups && !sameGroups(c.groups, old.get(c.id)?.groups.map(g => g.tag.value) ?? []))
    if (grouped.length) {
      const ids = await groupIds(tx, readGroups(grouped.flatMap(c => c.groups!)))
      await tx.customerTagMember.deleteMany({ where: { customerId: { in: grouped.map(c => c.id) } } })
      await tx.customerTagMember.createMany({ data: grouped.flatMap(c => c.groups!.map(g => ({ customerId: c.id, tagId: ids.get(g.toLowerCase())! }))) })
    }
    const touched = new Set([...moved, ...placed, ...rehomed, ...grouped].filter(c => !c.isNew).map(c => c.id))
    return { done: { added: added.length, changed: touched.size, same: changes.length - added.length - touched.size }, problems, hasGroups }
  }, { timeout: 60_000 }).catch(e => refuse(e, ''))
}
