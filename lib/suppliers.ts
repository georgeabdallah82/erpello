import { Prisma } from '@prisma/client'
import { isLocale, type Locale } from '@/lib/i18n'
import { holdProducts } from '@/lib/costs'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// Who the company buys from. A product's supplier is always one of these: the database adds a name typed on a product
// when it is new, and changes it there when the supplier is renamed (migration 20261229090000_buying).
type Input = { name: string; type: string | null; contact: string | null; phone: string | null; email: string | null; address: string | null; vatNumber: string | null; vatBps: number; paymentDays: number; language: Locale; notes: string | null; active: boolean }

// A rate typed as a percentage, 0 to 50 with up to two decimals, kept in hundredths of a percent.
export function readVatPercent(raw: unknown): number {
  const n = raw == null || raw === '' ? 0 : Number(raw), bps = Math.round(n * 100)
  if (!Number.isFinite(n) || bps < 0 || bps > 5000 || Math.abs(bps - n * 100) > 1e-6) throw userError('suppliers.err.vat')
  return bps
}
export function readSupplier(raw: unknown): Input {
  const x = (raw ?? {}) as Record<string, unknown>, text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null
  const name = String(x.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 160).trim(), email = text(x.email, 200), days = x.paymentDays == null || x.paymentDays === '' ? 0 : Number(x.paymentDays)
  if (!name) throw userError('suppliers.err.name')
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('suppliers.err.email')
  if (!Number.isInteger(days) || days < 0 || days > 365) throw userError('suppliers.err.days')
  return { name, type: text(String(x.type ?? '').replace(/\s+/g, ' '), 60), email, contact: text(x.contact, 120), phone: text(x.phone, 40), address: text(x.address, 300), vatNumber: text(x.vatNumber, 60), vatBps: readVatPercent(x.vatPercent), paymentDays: days, language: isLocale(x.language) ? x.language : 'en', notes: text(x.notes, 500), active: x.active !== false }
}
const taken = (e: unknown, name: string): never => { throw e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' ? userError('suppliers.err.taken', 409, undefined, { name }) : e }
async function free(tx: Tx, name: string, id = '') {
  const [other] = await tx.$queryRaw<{ name: string }[]>`SELECT "name" FROM "Supplier" WHERE lower("name") = lower(${name}) AND "id" <> ${id}`
  if (other) throw userError('suppliers.err.taken', 409, undefined, { name: other.name })
}
// The same type written another way takes the spelling that is there, so the list doesn't fill with doubles.
async function known(tx: Tx, input: Input, id = ''): Promise<Input> {
  const [same] = input.type ? await tx.$queryRaw<{ type: string }[]>`SELECT "type" FROM "Supplier" WHERE lower("type") = lower(${input.type}) AND "id" <> ${id} ORDER BY "createdAt", "id" LIMIT 1` : []
  return same ? { ...input, type: same.type } : input
}
export const supplierTypes = async () => (await db.supplier.findMany({ where: { type: { not: null } }, distinct: ['type'], select: { type: true }, orderBy: { type: 'asc' } })).map(s => s.type!)
const held = async (tx: Tx, id: string) => {
  await tx.$queryRaw`SELECT 1 AS ok FROM "Supplier" WHERE "id" = ${id} FOR UPDATE`
  return await tx.supplier.findUnique({ where: { id } }) ?? (() => { throw userError('suppliers.err.gone', 404) })()
}

export const createSupplier = (input: Input) => db.$transaction(async tx => { await free(tx, input.name); return tx.supplier.create({ data: await known(tx, input) }) }, TIMES).catch(e => taken(e, input.name))
export const updateSupplier = (id: string, input: Input) => db.$transaction(async tx => {
  const before = await held(tx, id); await free(tx, input.name, id)
  if (!input.active && await tx.purchaseOrder.count({ where: { supplierId: id, status: { in: ['DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED'] } } })) throw userError('suppliers.err.offOpen', 409)
  const now = await tx.supplier.update({ where: { id }, data: await known(tx, input, id) })
  // So a product page open since before can't save the old name back, which would bring the old supplier back.
  if (now.name !== before.name) {
    await holdProducts(tx, (await tx.product.findMany({ where: { vendor: now.name }, select: { id: true } })).map(p => p.id))
    await tx.product.updateMany({ where: { vendor: now.name }, data: { updatedAt: new Date() } })
  }
  return now
}, TIMES).catch(e => taken(e, input.name))
// Only one that was never used; any other is turned off and stays in the history.
export const deleteSupplier = (id: string) => db.$transaction(async tx => {
  const { name } = await held(tx, id)
  if (await tx.product.count({ where: { vendor: name } }) || await tx.purchaseOrder.count({ where: { supplierId: id } }) || await tx.supplierBill.count({ where: { supplierId: id } }) || await tx.supplierPayment.count({ where: { supplierId: id } })) throw userError('suppliers.err.used', 409)
  await tx.supplier.delete({ where: { id } })
  return { name }
}, TIMES)

// The supplier of an order, held as it is until this save ends.
export async function openSupplier(tx: Tx, id: unknown) {
  const [found] = await tx.$queryRaw<{ id: string; name: string; active: boolean }[]>`SELECT "id", "name", "active" FROM "Supplier" WHERE "id" = ${String(id ?? '')} FOR SHARE`
  if (!found) throw userError('suppliers.err.choose')
  if (!found.active) throw userError('suppliers.err.off', 409, undefined, { name: found.name })
  return found
}
export const openSuppliers = () => db.supplier.findMany({ where: { active: true }, select: { id: true, name: true, vatBps: true, paymentDays: true }, orderBy: { name: 'asc' } })

export async function supplierList(input: { q: string; type?: string; page: number; size: number }) {
  const has = { contains: input.q, mode: 'insensitive' as const }, where = { ...(input.type ? { type: input.type } : {}), ...(input.q ? { OR: [{ name: has }, { contact: has }, { phone: has }, { email: has }] } : {}) }
  const total = await db.supplier.count({ where }), pages = Math.max(1, Math.ceil(total / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.supplier.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }], skip: (page - 1) * input.size, take: input.size, include: { _count: { select: { products: { where: { status: { not: 'ARCHIVED' } } }, purchaseOrders: { where: { status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] } } } } } } })
  return { rows, total, page, pages }
}
