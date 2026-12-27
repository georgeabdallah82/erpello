import { Prisma } from '@prisma/client'
import { sayTo, type Say } from '@/components/paper'
import { companyToday, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { formatDateTime, type Locale } from '@/lib/i18n'
import { inUnits, qty } from '@/lib/measures'
import { listPrice } from '@/lib/list-price'
import { MAX_CENTS, formatMoney } from '@/lib/money'
import { share } from '@/lib/packs'
import { MAX_AMOUNT } from '@/lib/payables'
import { hashPassword, verifyPassword } from '@/lib/password'
import { ITS_PEOPLE, cleanPermissions, hasPermission, permissionsFor } from '@/lib/permissions'
import { pricesFor } from '@/lib/price-lists'
import { db } from '@/lib/prisma'
import { MAX_LBP, MAX_RATE, MIN_RATE, lbpOf, lbpText } from '@/lib/receivables'
import { holdCustomer, linePrices, owedBy, receivePayment, type LinePrices } from '@/lib/receivables-server'
import { findItems, type Found } from '@/lib/stock-list'
import { TIMES, moveStock, nextNumber, openLocation, readItem, readQuantity, shelves, sizeName, unitKey, type Tx, type Unit } from '@/lib/stock'
import { CHANGE, MAX_SALE_LINES, MOVEMENTS, TENDERS, backWorth, giveBack, offBy, poundsIn, priceSale, settle, type Off, type Row, type Tender } from '@/lib/till'
import { userError } from '@/lib/user-error'
import { addLines } from '@/lib/vat'

// The till: a cashier opens a register with a counted drawer, sells, and closes it with a counted drawer. Every write first holds
// the shift, so a close waits for a sale in progress and counts it, and a closed till takes nothing more. A save carries a
// `clientRef` made by the page: sent twice, it makes one record. Prices, VAT and change are worked out here; the page only says
// what it showed, and when that is no longer right the cashier looks again. The database refuses changing or deleting any of it.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (raw: unknown, max: number) => text(raw, max) || null
const refOf = (raw: unknown) => { const r = text(raw, 80); if (!/^[\w-]{8,80}$/.test(r)) throw userError('error.invalid'); return r }
const whole = (raw: unknown, min: number, max: number) => { if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > max) throw userError('bills.err.amount'); return raw as number }
type Actor = Parameters<typeof hasPermission>[0] & { id: string; name: string }

// ---- The day's rate ----
// Every rate is kept. A sale, a payment and a shift keep the one they used.
export async function currentRate(tx: Pick<Tx, 'posExchangeRate'> = db): Promise<number | null> {
  return (await tx.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], select: { lbpPerUsd: true } }))?.lbpPerUsd ?? null
}
export async function setRate(actorId: string, raw: unknown) {
  if (!Number.isInteger(raw) || (raw as number) < MIN_RATE || (raw as number) > MAX_RATE) throw userError('receive.err.rate')
  return { before: await currentRate(), now: (await db.posExchangeRate.create({ data: { lbpPerUsd: raw as number, setById: actorId } })).lbpPerUsd }
}

// ---- A manager's yes ----
// A manager types their PIN on the cashier's screen. Five wrong tries lock that PIN for 15 minutes.
const TRIES = 5, LOCK = 15 * 60_000
type Staff = { id: string; name: string; role: Parameters<typeof permissionsFor>[0]; staffRoleId: string | null; staffRole: { permissions: string[] } | null }
const approves = (u: Staff) => (u.staffRoleId ? cleanPermissions(u.staffRole?.permissions) : permissionsFor(u.role)).includes('pos.approve')
const managers = async (where: Prisma.UserWhereInput = {}) => (await db.user.findMany({ where: { ...ITS_PEOPLE, isActive: true, ...where }, select: { id: true, name: true, role: true, staffRoleId: true, staffRole: { select: { permissions: true } } }, orderBy: { name: 'asc' } })).filter(approves)
export async function approvers() {
  const pins = new Set((await db.posManagerPin.findMany({ select: { userId: true } })).map(p => p.userId))
  return (await managers()).filter(m => pins.has(m.id)).map(m => ({ id: m.id, name: m.name }))
}
export async function savePin(userId: string, raw: unknown) {
  const pin = String(raw ?? '').trim()
  if (!/^\d{4,8}$/.test(pin) || /^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw userError('till.err.pin')
  const pinHash = await hashPassword(pin)
  await db.posManagerPin.upsert({ where: { userId }, create: { userId, pinHash }, update: { pinHash, failedCount: 0, lockedUntil: null } })
}
export type Yes = { id: string; name: string } | null
// Whoever may approve does so by doing it. For anyone else: the manager whose PIN came with the request, or nobody. Looked at
// before the save begins, so a wrong try is counted even when nothing is saved.
export async function approval(actor: Actor, raw: unknown): Promise<Yes> {
  if (hasPermission(actor, 'pos.approve')) return { id: actor.id, name: actor.name }
  const { managerId, pin } = (raw ?? {}) as { managerId?: unknown; pin?: unknown }
  if (!managerId) return null
  const id = String(managerId), [manager] = await managers({ id }), row = await db.posManagerPin.findUnique({ where: { userId: id } })
  if (!manager || !row) throw userError('till.err.manager', 403, 'APPROVAL')
  if (row.lockedUntil && +row.lockedUntil > Date.now()) throw userError('till.err.locked', 403, 'APPROVAL')
  // Counted before the PIN is looked at, one try at a time, so many tries at once can't get past the lock.
  const { count } = await db.posManagerPin.updateMany({ where: { userId: id, failedCount: row.failedCount, OR: [{ lockedUntil: null }, { lockedUntil: { lte: new Date() } }] }, data: row.failedCount + 1 >= TRIES ? { failedCount: 0, lockedUntil: new Date(Date.now() + LOCK) } : { failedCount: { increment: 1 }, lockedUntil: null } })
  if (!count) throw userError('till.err.wrongPin', 403, 'APPROVAL')
  if (!(await verifyPassword(String(pin ?? '').trim(), row.pinHash))) throw userError(row.failedCount + 1 >= TRIES ? 'till.err.locked' : 'till.err.wrongPin', 403, 'APPROVAL')
  await db.posManagerPin.updateMany({ where: { userId: id, pinHash: row.pinHash }, data: { failedCount: 0, lockedUntil: null } })
  return manager
}

// ---- Registers and rules ----
export const registers = () => db.posRegister.findMany({ orderBy: [{ status: 'asc' }, { name: 'asc' }], include: { location: { select: { name: true, status: true } }, shifts: { where: { status: 'OPEN' }, select: { id: true, cashierId: true } } } })
export async function saveRegister(id: string | null, raw: Record<string, unknown>) {
  const name = text(raw.name, 60), status = raw.active === false ? 'RETIRED' : 'ACTIVE'
  if (!name) throw userError('till.err.name')
  return db.$transaction(async tx => {
    if (await tx.posRegister.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(id ? { NOT: { id } } : {}) } })) throw userError('till.err.taken', 409, undefined, { name })
    const locationId = (await openLocation(tx, raw.locationId)).id
    if (!id) return tx.posRegister.create({ data: { name, status, locationId } })
    // Held, so nobody opens it meanwhile. One that is open keeps its place until it is closed.
    const [was] = await tx.$queryRaw<{ locationId: string; status: string }[]>`SELECT "locationId", "status" FROM "PosRegister" WHERE "id" = ${id} FOR UPDATE`
    if (!was) throw userError('till.err.register', 404)
    if ((was.locationId !== locationId || was.status !== status) && await tx.posShift.count({ where: { registerId: id, status: 'OPEN' } })) throw userError('till.err.inUse', 409)
    return tx.posRegister.update({ where: { id }, data: { name, status, locationId } })
  }, TIMES)
}
export async function saveRules(raw: Record<string, unknown>) {
  const data = { tillDiscount: whole(raw.discount, 0, 100), tillReturn: whole(raw.return, 0, MAX_CENTS), tillDifference: whole(raw.difference, 0, MAX_CENTS), tillStep: whole(raw.step, 1, 1_000_000), receiptNote: String(raw.note ?? '').trim().slice(0, 500) || null }
  await db.companyProfile.update({ where: { id: 1 }, data })
  return data
}
const rulesOf = (tx: Tx) => tx.companyProfile.findUniqueOrThrow({ where: { id: 1 } })

// ---- Shifts ----
type Shift = { id: string; number: string; cashierId: string; registerId: string; status: string; openingUsd: number; openingLbp: number }
async function hold(tx: Tx, where: Prisma.Sql): Promise<Shift | undefined> { return (await tx.$queryRaw<Shift[]>`SELECT "id", "number", "cashierId", "registerId", "status", "openingUsd", "openingLbp" FROM "PosShift" WHERE ${where} FOR UPDATE`)[0] }
// The cashier's own open till, held until this save ends.
async function myShift(tx: Tx, cashierId: string) { return await hold(tx, Prisma.sql`"cashierOpenKey" = ${cashierId}`) ?? (() => { throw userError('till.err.closed', 409, 'NO_SHIFT') })() }
export async function openShift(actor: Actor, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), openingUsd = whole(input.usd ?? 0, 0, MAX_CENTS), openingLbp = whole(input.lbp ?? 0, 0, MAX_LBP)
  return db.$transaction(async tx => {
    // One opening at a time for a register, and for a cashier.
    const [register] = await tx.$queryRaw<{ id: string; name: string; status: string; locationId: string }[]>`SELECT "id", "name", "status", "locationId" FROM "PosRegister" WHERE "id" = ${String(input.registerId ?? '')} FOR UPDATE`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`till:${actor.id}`}))`
    const same = await tx.posShift.findUnique({ where: { clientRef } })
    if (same) return { shift: same, again: true }
    if (register?.status !== 'ACTIVE') throw userError('till.err.register', 404)
    await openLocation(tx, register.locationId)
    if (await tx.posShift.count({ where: { cashierOpenKey: actor.id } })) throw userError('till.err.yours', 409)
    if (await tx.posShift.count({ where: { registerOpenKey: register.id } })) throw userError('till.err.busy', 409, undefined, { name: register.name })
    const rate = await currentRate(tx)
    if (openingLbp && !rate) throw userError('till.err.noRate', 409)
    return { again: false, shift: await tx.posShift.create({ data: { number: await nextNumber(tx, 'tillShift', 'SH'), registerId: register.id, cashierId: actor.id, registerOpenKey: register.id, cashierOpenKey: actor.id, openingUsd, openingLbp, openRate: rate, clientRef } }) }
  }, TIMES)
}
// What went through a drawer: sales with their change, returns, payments on accounts, and cash put in or taken out.
export type Drawer = { sales: { count: number; total: number; discount: number }; returns: { count: number; total: number }; by: Record<string, number>; pounds: number; back: Record<string, number>; accounts: Record<string, number>; moved: { type: string; currency: string; amount: number }[]; usd: number; lbp: number }
export async function drawer(tx: Pick<Tx, '$queryRaw'>, s: { id: string; openingUsd: number; openingLbp: number }): Promise<Drawer> {
  const [kinds, [sales], [returns], accounts, moved] = [
    await tx.$queryRaw<{ method: string; back: boolean; n: number; lbp: number }[]>`SELECT "method", "returnId" IS NOT NULL AS back, sum("amount")::float8 AS n, COALESCE(sum("lbp"), 0)::float8 AS lbp FROM "TillPayment" WHERE "shiftId" = ${s.id} GROUP BY 1, 2`,
    await tx.$queryRaw<{ count: number; total: number; discount: number }[]>`SELECT count(*)::int AS count, COALESCE(sum("grandTotal"), 0)::float8 AS total, COALESCE(sum("discountTotal"), 0)::float8 AS discount FROM "Order" WHERE "posShiftId" = ${s.id}`,
    await tx.$queryRaw<{ count: number; total: number }[]>`SELECT count(*)::int AS count, COALESCE(sum("refundAmount"), 0)::float8 AS total FROM "ReturnRequest" WHERE "posShiftId" = ${s.id}`,
    await tx.$queryRaw<{ method: string; n: number; lbp: number }[]>`SELECT "method", -sum("amount")::float8 AS n, COALESCE(sum("lbp"), 0)::float8 AS lbp FROM "CustomerAccountEntry" WHERE "shiftId" = ${s.id} AND "type" = 'PAYMENT' AND "voidedAt" IS NULL GROUP BY 1`,
    await tx.$queryRaw<{ type: string; currency: string; amount: number }[]>`SELECT "type", "currency", sum("amount")::float8 AS amount FROM "PosCashMovement" WHERE "shiftId" = ${s.id} GROUP BY 1, 2 ORDER BY 1, 2`,
  ]
  const add = (list: number[]) => list.reduce((a, b) => a + b, 0), pick = (back: boolean) => Object.fromEntries(kinds.filter(k => k.back === back).map(k => [k.method, k.n]))
  return { sales, returns, by: pick(false), pounds: add(kinds.filter(k => !k.back).map(k => k.lbp)), back: pick(true), accounts: Object.fromEntries(accounts.map(a => [a.method, a.n])), moved,
    usd: s.openingUsd + add([...kinds.filter(k => k.method === 'CASH').map(k => k.n), ...accounts.filter(a => a.method === 'CASH').map(a => a.n), ...moved.filter(m => m.currency === 'USD').map(m => m.amount)]),
    lbp: s.openingLbp + add([...kinds.map(k => k.lbp), ...accounts.map(a => a.lbp), ...moved.filter(m => m.currency === 'LBP').map(m => m.amount)]) }
}
// Never more out of a drawer than it holds.
async function holds(tx: Tx, shift: Shift, out: { usd: number; lbp: number }) {
  if (!out.usd && !out.lbp) return
  const { usd, lbp } = await drawer(tx, shift)
  if (out.usd > usd || out.lbp > lbp) throw userError('till.err.drawer', 409)
}
const need = (yes: Yes, key: Parameters<typeof userError>[0], vars?: Record<string, string | number>) => { if (!yes) throw userError(key, 403, 'APPROVAL', vars); return yes.id }

// Cash put in, or taken out for an expense, for the bank or by the owner. Taking out needs a manager.
export async function moveCash(actor: Actor, input: Record<string, unknown>) {
  const type = MOVEMENTS.find(m => m === input.type), currency = input.currency === 'LBP' ? 'LBP' : 'USD', n = whole(input.amount, 1, currency === 'LBP' ? MAX_LBP : MAX_CENTS), reason = text(input.reason, 300), clientRef = refOf(input.clientRef)
  if (!type) throw userError('error.invalid')
  if (reason.length < 3) throw userError('receive.err.reason')
  const yes = await approval(actor, input.approval)
  return db.$transaction(async tx => {
    const shift = await myShift(tx, actor.id), same = await tx.posCashMovement.findUnique({ where: { clientRef } })
    if (same) return { movement: same, again: true }
    const rate = currency === 'LBP' ? await currentRate(tx) : null
    if (currency === 'LBP' && !rate) throw userError('till.err.noRate', 409)
    const approvedById = type === 'CASH_IN' ? null : need(yes, 'till.err.cashOut'), sign = type === 'CASH_IN' ? 1 : -1
    if (sign < 0) await holds(tx, shift, currency === 'USD' ? { usd: n, lbp: 0 } : { usd: 0, lbp: n })
    return { again: false, movement: await tx.posCashMovement.create({ data: { shiftId: shift.id, type, currency, amount: sign * n, value: sign * (rate ? poundsIn(n, rate) : n), rate, reason, cashierId: actor.id, approvedById, clientRef } }) }
  }, TIMES)
}
// The cashier counts first; what the drawer should hold is not shown before. A manager can close a till someone left open.
export async function closeShift(actor: Actor, id: string, input: Record<string, unknown>) {
  const countedUsd = whole(input.usd, 0, MAX_CENTS), countedLbp = whole(input.lbp, 0, MAX_LBP), yes = await approval(actor, input.approval)
  return db.$transaction(async tx => {
    const shift = await hold(tx, Prisma.sql`"id" = ${id}`)
    if (!shift || (shift.cashierId !== actor.id && !hasPermission(actor, 'pos.approve'))) throw userError('till.err.noShift', 404)
    if (shift.status === 'CLOSED') throw userError('till.err.wasClosed', 409)
    const rules = await rulesOf(tx), rate = await currentRate(tx), { usd, lbp } = await drawer(tx, shift), difference = offBy(countedUsd - usd, countedLbp - lbp, rate)
    const closeApprovedById = Math.abs(difference) > rules.tillDifference ? need(yes, difference < 0 ? 'till.err.short' : 'till.err.overCount', { amount: formatMoney(Math.abs(difference), 'en') }) : null
    return tx.posShift.update({ where: { id }, data: { status: 'CLOSED', registerOpenKey: null, cashierOpenKey: null, closedAt: new Date(), closedById: actor.id, closeApprovedById, closeRate: rate, closeNote: optional(input.note, 500), expectedUsd: usd, expectedLbp: lbp, countedUsd, countedLbp, difference } })
  }, TIMES)
}

// ---- Selling ----
// Found by a word or a scanned barcode; with nothing typed, what sells most. Only what is on sale, with this customer's prices.
// `category` is its place in the till's categories, for its colour. `tracked`: its count means something.
export type TillItem = Found & Pick<LinePrices, 'taxable' | 'packs' | 'prices'> & { photo: string | null; category: string | null; tracked: boolean }
export const tillCategories = () => db.collection.findMany({ where: { isActive: true, products: { some: { product: { status: 'ACTIVE' } } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 60, select: { id: true, name: true } })
export async function tillItems(raw: unknown, customerId: string, locationId: string, category = ''): Promise<TillItem[]> {
  const q = String(raw ?? '').trim()
  const found = q ? await findItems(q, locationId, true) : await db.$queryRaw<Found[]>`SELECT p."id" AS "productId", v."id" AS "variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", COALESCE(i."quantity", 0)::int AS "onHand", COALESCE(i."quantity" - i."reserved", 0)::int AS free, false AS exact, NULL AS pack
    FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" LEFT JOIN "InventoryItem" i ON i."productId" = p."id" AND i."variantId" IS NOT DISTINCT FROM v."id" AND i."locationId" = ${locationId}
      LEFT JOIN (SELECT x."productId", x."variantId", count(*) AS n FROM "OrderItem" x JOIN "Order" o ON o."id" = x."orderId" WHERE o."channel" = 'pos' AND o."createdAt" > now() - interval '60 days' GROUP BY 1, 2) s ON s."productId" = p."id" AND s."variantId" IS NOT DISTINCT FROM v."id"
    WHERE p."status" = 'ACTIVE' AND (${category} = '' OR EXISTS (SELECT 1 FROM "CollectionProduct" c WHERE c."productId" = p."id" AND c."collectionId" = ${category})) ORDER BY s.n DESC NULLS LAST, (NOT p."trackInventory" OR COALESCE(i."quantity" - i."reserved", 0) > 0) DESC, lower(p."name"), v."name" NULLS FIRST LIMIT 60`
  const ids = found.map(f => f.productId), [prices, on] = await Promise.all([linePrices(customerId, found), db.product.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, trackInventory: true, images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } }, collections: { where: { collection: { isActive: true } }, orderBy: [{ collection: { sortOrder: 'asc' } }, { collection: { name: 'asc' } }], take: 1, select: { collectionId: true } } } })])
  return found.flatMap(f => { const p = prices.find(x => unitKey(x) === unitKey(f)); const own = on.find(x => x.id === f.productId); return p && own ? [{ ...f, taxable: p.taxable, packs: p.packs, prices: p.prices, photo: own.images[0]?.url ?? null, category: own.collections[0]?.collectionId ?? null, tracked: own.trackInventory }] : [] })
}
type Asked = { unit: ReturnType<typeof readItem>; quantity: number; unitPrice: number; packName: string | null; lowered: boolean }
function readSale(raw: unknown): Asked[] {
  if (!Array.isArray(raw) || !raw.length) throw userError('till.err.empty')
  if (raw.length > MAX_SALE_LINES) throw userError('invoices.err.tooMany', 400, undefined, { max: MAX_SALE_LINES })
  return (raw as Record<string, unknown>[]).map(l => { const unit = readItem(l); return { unit, quantity: readQuantity(l?.quantity, 1, unit.measure), unitPrice: whole(l?.unitPrice, 0, MAX_CENTS), packName: l?.pack ? String((l.pack as { name?: unknown }).name ?? '') : null, lowered: l?.lowered === true } })
}
function readOff(raw: unknown): Off {
  const x = (raw ?? {}) as { percent?: unknown; amount?: unknown }
  if (x.percent) { const n = Number(x.percent); if (!(n > 0 && n <= 100)) throw userError('invoices.err.discount'); return { percent: n } }
  return x.amount ? { amount: whole(x.amount, 1, MAX_CENTS) } : null
}
export const saleRef = (id: string) => `sale:${id}`, returnRef = (id: string) => `salereturn:${id}`
const pay = (tx: Tx, shiftId: string, of: { orderId: string } | { returnId: string }, rows: Row[]) => tx.tillPayment.createMany({ data: rows.map(r => ({ shiftId, ...of, ...r })) })
const cashOut = (rows: Row[]) => ({ usd: -rows.filter(r => r.method === 'CASH').reduce((n, r) => n + r.amount, 0), lbp: -rows.reduce((n, r) => n + (r.lbp ?? 0), 0) })

// `total`, `rate`: what the page showed. A price lowered by hand (`lowered`) and a discount count together: more than the cashier may
// give needs a manager. Goods leave the register's location.
export async function createSale(actor: Actor, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), asked = readSale(input.lines), off = readOff(input.discount), change = CHANGE.find(c => c === input.change) ?? 'BOTH', yes = await approval(actor, input.approval)
  return db.$transaction(async tx => {
    const shift = await myShift(tx, actor.id), same = await tx.order.findUnique({ where: { clientRef } })
    if (same) { if (same.cashierId !== actor.id) throw userError('error.invalid'); return { sale: same, again: true } }
    const rules = await rulesOf(tx), rate = await currentRate(tx), customer = input.customerId ? await holdCustomer(tx, input.customerId) : null
    if (customer && !customer.active) throw userError('invoices.err.off', 409, undefined, { name: customer.name })
    const ids = [...new Set(asked.map(l => l.unit.productId))], { vatBps, pricesWithVat: vatIncluded } = rules
    const products = new Map((await tx.product.findMany({ where: { id: { in: ids } }, include: { packs: true, variants: true } })).map(p => [p.id, p])), list = await pricesFor(customer?.id ?? null, ids, tx)
    const goods = new Map<string, Unit & { measure: 'PIECE' | 'KG' | 'L' | 'M'; quantity: number }>()
    const items = asked.map(l => {
      const p = products.get(l.unit.productId), size = p?.variants.find(v => v.id === l.unit.variantId) ?? null
      if (!p || (l.unit.variantId && !size)) throw userError('products.err.gone', 404)
      const name = sizeName(p.name, size?.name ?? null)
      if (p.status !== 'ACTIVE') throw userError('till.err.notOnSale', 409, undefined, { name })
      if (!l.unit.variantId && p.variants.length) throw userError('stock.err.item', 409)
      if (p.measure !== l.unit.measure) throw userError('measure.err.changed', 409, undefined, { name: p.name })
      const found = l.packName === null ? null : p.packs.find(k => k.name === l.packName)
      if (found === undefined || (found && l.quantity % found.size)) throw userError('packs.err.gone', 409, undefined, { name: l.packName! })
      const pack = found && { name: found.name, size: found.size }, normal = listPrice(list, { productId: p.id, variantId: l.unit.variantId, own: size?.price ?? p.basePrice, measure: p.measure }, pack).price
      if (l.lowered ? l.unitPrice > normal : l.unitPrice !== normal) throw userError(l.lowered ? 'till.err.raised' : 'till.err.price', 409, l.lowered ? undefined : 'CHANGED', { name })
      if (p.trackInventory) { const key = unitKey(l.unit), g = goods.get(key); if (g) g.quantity += l.quantity; else goods.set(key, { ...l.unit, quantity: l.quantity }) }
      return { productId: p.id, variantId: l.unit.variantId, name, sku: size?.sku ?? p.sku, measure: p.measure, pack, quantity: l.quantity, unitPrice: l.unitPrice, listPrice: normal, vatBps: p.taxable ? vatBps : 0 }
    })
    const sums = priceSale(items, off, vatIncluded)
    if (sums.total < 1 || sums.total > MAX_AMOUNT) throw userError('bills.err.total')
    if (sums.total !== input.total) throw userError('invoices.err.changed', 409, 'CHANGED')
    let approvedById: string | null = null
    if (sums.given > 0 && (!hasPermission(actor, 'pos.discount') || sums.given * 100 > sums.list * rules.tillDiscount)) approvedById = need(yes, 'till.err.discount', { amount: formatMoney(sums.given, 'en') })
    const paid = (input.paid ?? {}) as Record<string, unknown>
    const { rows, left } = settle(sums.total, Object.fromEntries(TENDERS.map(m => [m, (paid[m] ?? 0) as number])), { rate, step: rules.tillStep, change })
    if (rows.some(r => r.method === 'CASH_LBP') && rate !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
    if (left) throw userError('till.err.left', 409, undefined, { amount: formatMoney(left, 'en') })
    const later = rows.find(r => r.method === 'ACCOUNT')?.amount ?? 0
    if (later) {
      if (!customer) throw userError('till.err.who')
      // What they paid ahead is used first. Owing after that is for customers with days to pay or a limit, within it.
      const { owed, ahead } = await owedBy(tx, customer.id), after = owed - ahead + later
      if (after > 0 && (customer.limit ? after > customer.limit : !customer.days)) approvedById = need(yes, 'till.err.later', { name: customer.name, amount: formatMoney(after, 'en') })
    }
    await holds(tx, shift, cashOut(rows))
    const { locationId } = await tx.posRegister.findUniqueOrThrow({ where: { id: shift.registerId } }), id = crypto.randomUUID(), units = [...goods.values()]
    if (units.length) {
      await openLocation(tx, locationId)
      const shelf = await shelves(tx, locationId, units)
      await moveStock(tx, { type: 'SALE_FULFILLMENT', reason: null, referenceId: saleRef(id), actorId: actor.id, costed: true }, units.map(u => ({ inventoryId: shelf.get(unitKey(u))!, delta: -u.quantity })))
    }
    const orderNumber = await nextNumber(tx, 'tillSale', 'S'), most = [...rows].sort((a, b) => b.amount - a.amount)[0].method
    const sale = await tx.order.create({ data: { id, orderNumber, channel: 'pos', userId: customer?.id ?? null, cashierId: actor.id, posShiftId: shift.id, locationId, clientRef, approvedById, currency: rules.currency, lbpRate: rate, vatBps, vatIncluded, subtotal: sums.subtotal, discountTotal: sums.discount, taxTotal: sums.vat, grandTotal: sums.total, notes: optional(input.note, 300),
      status: 'DELIVERED', fulfillmentStatus: 'FULFILLED', paymentStatus: 'PAID', paymentMethod: most === 'CASH_LBP' ? 'CASH' : most === 'ACCOUNT' ? 'WALLET' : most,
      items: { create: items.map(({ pack, ...i }, n) => ({ ...i, position: n, packName: pack?.name ?? null, packSize: pack?.size ?? null, discount: sums.lines[n].discount, totalPrice: sums.lines[n].total, vatAmount: sums.lines[n].vatAmount })) } } })
    await pay(tx, shift.id, { orderId: id }, rows)
    if (later) await tx.customerAccountEntry.create({ data: { type: 'CHARGE', userId: customer!.id, orderId: id, shiftId: shift.id, amount: later, currency: rules.currency, onDay: readDay(await companyToday())!, reference: orderNumber, actorId: actor.id, approvedById, clientRef: `sale:${id}` } })
    return { again: false, sale }
  }, TIMES)
}

// ---- Returns ----
// Chosen quantities of a sale come back, worth what was paid for them. `goods`: back on the shelf they left; otherwise damaged, and
// a loss. Worth as much as the company's limit or more, it needs a manager.
export async function createReturn(actor: Actor, saleId: string, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), reason = text(input.reason, 300), method = TENDERS.find(m => m === input.method), yes = await approval(actor, input.approval)
  if (reason.length < 3) throw userError('receive.err.reason')
  if (!method) throw userError('bills.err.method')
  const wanted = (Array.isArray(input.lines) ? input.lines.slice(0, MAX_SALE_LINES) as Record<string, unknown>[] : []).map(l => ({ id: String(l?.id ?? ''), quantity: readQuantity(l?.quantity, 0, 'KG'), goods: l?.goods === true })).filter(l => l.quantity)
  if (!wanted.length || new Set(wanted.map(l => l.id)).size !== wanted.length) throw userError('credits.err.nothing')
  return db.$transaction(async tx => {
    const shift = await myShift(tx, actor.id), same = await tx.returnRequest.findUnique({ where: { clientRef } })
    if (same) { if (same.cashierId !== actor.id) throw userError('error.invalid'); return { back: same, again: true } }
    await tx.$queryRaw`SELECT 1 AS ok FROM "Order" WHERE "id" = ${saleId} FOR UPDATE`
    const found = await returnable(saleId, tx)
    if (!found) throw userError('till.err.noSale', 404)
    const { sale } = found, rules = await rulesOf(tx), rate = await currentRate(tx), customer = sale.userId ? await holdCustomer(tx, sale.userId) : null
    const items = wanted.map(w => {
      const l = found.lines.find(x => x.id === w.id)
      if (!l) throw userError('error.invalid')
      if (w.quantity > l.left) throw userError('bills.err.left', 409, undefined, { name: l.name, left: inUnits(l.left, l.measure) })
      return { ...w, line: l, ...backWorth(l, l.quantity - l.left, w.quantity) }
    }), sums = addLines(items, sale.vatIncluded), value = sums.total
    if (!value) throw userError('credits.err.free')
    if (value !== input.total) throw userError('invoices.err.changed', 409, 'CHANGED')
    const approvedById = value >= rules.tillReturn ? need(yes, 'till.err.return', { amount: formatMoney(value, 'en') }) : null
    if (method === 'CASH_LBP' && rate !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
    const rows = giveBack(value, method, found.moved, { rate, step: rules.tillStep }), onAccount = -(rows.find(r => r.method === 'ACCOUNT')?.amount ?? 0)
    if (onAccount && !customer) throw userError('till.err.who')
    await holds(tx, shift, cashOut(rows))
    const id = crypto.randomUUID(), number = await nextNumber(tx, 'tillReturn', 'R'), good = new Map<string, number>()
    for (const i of items) if (i.goods) { const k = unitKey(i.line); good.set(k, (good.get(k) ?? 0) + i.quantity) }
    // Only what this sale took out can come back, to the shelf it left.
    const took = good.size ? await tx.$queryRaw<(Unit & { inventoryId: string })[]>`SELECT DISTINCT i."productId", i."variantId", i."id" AS "inventoryId" FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" WHERE m."referenceId" = ${saleRef(saleId)}` : []
    const put = took.flatMap(m => (good.has(unitKey(m)) ? [{ inventoryId: m.inventoryId, delta: good.get(unitKey(m))! }] : []))
    if (put.length) await moveStock(tx, { type: 'RETURN', reason, referenceId: returnRef(id), actorId: actor.id, costed: true }, put)
    const back = await tx.returnRequest.create({ data: { id, number, orderId: saleId, customerId: sale.userId, status: 'REFUNDED', reason, refundAmount: value, vatAmount: sums.vat, restock: put.length > 0, locationId: put.length ? sale.locationId : null, receivedAt: new Date(), refundedAt: new Date(), posShiftId: shift.id, cashierId: actor.id, approvedById, clientRef,
      items: { create: items.map(i => ({ orderItemId: i.id, productId: i.line.productId, variantId: i.line.variantId, quantity: i.quantity, condition: i.goods ? 'SELLABLE' : 'DAMAGED', total: i.total, vatAmount: i.vatAmount })) } } })
    await pay(tx, shift.id, { returnId: id }, rows)
    if (onAccount) await tx.customerAccountEntry.create({ data: { type: 'REFUND', userId: customer!.id, orderId: saleId, returnId: id, shiftId: shift.id, amount: -onAccount, currency: sale.currency, onDay: readDay(await companyToday())!, reference: number, note: reason, actorId: actor.id, approvedById, clientRef: `return:${id}` } })
    await tx.order.update({ where: { id: saleId }, data: { paymentStatus: value === found.left ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } })
    return { again: false, back }
  }, TIMES)
}
// A sale with what of it can still come back. `moved`: how it was paid, less what was given back already.
export async function returnable(id: string, tx: Tx | typeof db = db) {
  const sale = await tx.order.findFirst({ where: { id, channel: 'pos' }, include: { items: { orderBy: [{ position: 'asc' }, { id: 'asc' }] }, tillPayments: { orderBy: [{ createdAt: 'asc' }, { amount: 'desc' }] } } })
  if (!sale) return null
  const returns = await tx.returnRequest.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' }, include: { items: true, tillPayments: true } }), gone = new Map<string, number>()
  for (const r of returns) for (const i of r.items) gone.set(i.orderItemId, (gone.get(i.orderItemId) ?? 0) + i.quantity)
  return { sale, returns, lines: sale.items.map(l => ({ ...l, left: l.quantity - (gone.get(l.id) ?? 0) })), left: sale.grandTotal - returns.reduce((n, r) => n + r.refundAmount, 0), moved: [...sale.tillPayments, ...returns.flatMap(r => r.tillPayments)].map(p => ({ method: p.method, amount: p.amount })) }
}

// A customer pays what they owe, or a deposit, into this drawer.
export async function payAtTill(actor: Actor, input: Record<string, unknown>) {
  if (!TENDERS.some(m => m === input.method && m !== 'ACCOUNT')) throw userError('bills.err.method')
  return receivePayment(actor.id, { ...input, invoiceId: null, paidOn: await companyToday() }, async tx => {
    const shift = await myShift(tx, actor.id)
    if (input.method === 'CASH_LBP' && await currentRate(tx) !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
    return shift.id
  })
}

// ---- Reading ----
async function names(ids: (string | null | undefined)[]) { return new Map((await db.user.findMany({ where: { id: { in: [...new Set(ids.filter((i): i is string => !!i))] } }, select: { id: true, name: true } })).map(u => [u.id, u.name])) }
export async function tillNow(userId: string) {
  const [shift, all] = await Promise.all([db.posShift.findUnique({ where: { cashierOpenKey: userId }, include: { register: { include: { location: { select: { name: true } } } } } }), registers()]), who = await names(all.flatMap(r => r.shifts.map(s => s.cashierId)))
  return { shift, registers: all.filter(r => r.status === 'ACTIVE' && r.location.status === 'ACTIVE').map(r => ({ id: r.id, name: r.name, location: r.location.name, openBy: r.shifts[0] ? who.get(r.shifts[0].cashierId) ?? '' : null })) }
}
export type SaleRow = { id: string; number: string; at: Date; cashier: string | null; customer: string | null; register: string; items: number; total: number; returned: number }
// `cashierId`: only theirs; a whole receipt number finds anyone's, to take something back.
export async function saleList(input: { q: string; cashierId: string; shiftId?: string; page: number; size: number }) {
  const { q, cashierId } = input, number = /^(S-)?\d{1,9}$/i.test(q) ? `S-${q.replace(/\D/g, '').padStart(5, '0')}` : ''
  const from = Prisma.sql`FROM "Order" o JOIN "PosShift" s ON s."id" = o."posShiftId" JOIN "PosRegister" r ON r."id" = s."registerId" LEFT JOIN "User" u ON u."id" = o."cashierId" LEFT JOIN "Customer" c ON c."id" = o."userId"
    WHERE o."channel" = 'pos' AND (${input.shiftId ?? ''} = '' OR o."posShiftId" = ${input.shiftId ?? ''}) AND (o."orderNumber" = ${number} OR ((${cashierId} = '' OR o."cashierId" = ${cashierId}) AND (${q} = '' OR strpos(lower(COALESCE(c."name", '')), lower(${q})) > 0 OR strpos(lower(COALESCE(u."name", '')), lower(${q})) > 0)))`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<SaleRow[]>`SELECT o."id", o."orderNumber" AS number, o."createdAt" AS at, u."name" AS cashier, c."name" AS customer, r."name" AS register, (SELECT count(*)::int FROM "OrderItem" i WHERE i."orderId" = o."id") AS items, o."grandTotal" AS total, COALESCE((SELECT sum(x."refundAmount") FROM "ReturnRequest" x WHERE x."orderId" = o."id"), 0)::int AS returned
    ${from} ORDER BY o."createdAt" DESC, o."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, page, pages }
}
export async function salePage(id: string) {
  const found = await returnable(id)
  if (!found) return null
  const { sale, returns } = found, [customer, shift, who] = await Promise.all([sale.userId ? db.customer.findUnique({ where: { id: sale.userId } }) : null, db.posShift.findUniqueOrThrow({ where: { id: sale.posShiftId! }, include: { register: { include: { location: true } } } }), names([sale.cashierId, sale.approvedById, ...returns.flatMap(r => [r.cashierId, r.approvedById])])])
  return { ...found, customer, shift, who }
}
export type ShiftRow = { id: string; number: string; register: string; cashier: string | null; openedAt: Date; closedAt: Date | null; status: string; sales: number; total: number; difference: number | null }
export async function shiftList(input: { cashierId: string; page: number; size: number }) {
  const from = Prisma.sql`FROM "PosShift" s JOIN "PosRegister" r ON r."id" = s."registerId" LEFT JOIN "User" u ON u."id" = s."cashierId" WHERE (${input.cashierId} = '' OR s."cashierId" = ${input.cashierId})`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<ShiftRow[]>`SELECT s."id", s."number", r."name" AS register, u."name" AS cashier, s."openedAt", s."closedAt", s."status", s."difference", (SELECT count(*)::int FROM "Order" o WHERE o."posShiftId" = s."id") AS sales, (COALESCE((SELECT sum(o."grandTotal") FROM "Order" o WHERE o."posShiftId" = s."id"), 0) - COALESCE((SELECT sum(x."refundAmount") FROM "ReturnRequest" x WHERE x."posShiftId" = s."id"), 0))::float8 AS total
    ${from} ORDER BY s."status" = 'OPEN' DESC, s."openedAt" DESC, s."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, page, pages }
}
export async function shiftPage(id: string) {
  const shift = await db.posShift.findUnique({ where: { id }, include: { register: { include: { location: { select: { name: true } } } }, movements: { orderBy: { createdAt: 'asc' } }, returns: { orderBy: { createdAt: 'asc' }, select: { id: true, number: true, orderId: true, refundAmount: true, reason: true, createdAt: true, order: { select: { orderNumber: true } } } } } })
  if (!shift) return null
  const [figures, who] = await Promise.all([drawer(db, shift), names([shift.cashierId, shift.closedById, shift.closeApprovedById, ...shift.movements.flatMap(m => [m.cashierId, m.approvedById])])])
  return { shift, figures, who }
}
// Home: what the tills sold today, less what came back.
export async function soldToday(timeZone: string) {
  const today = await companyToday(), here = Prisma.sql`((x."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone})::date = ${today}::date`
  const [r] = await db.$queryRaw<{ count: number; total: number; open: number }[]>`SELECT (SELECT count(*)::int FROM "Order" x WHERE x."channel" = 'pos' AND ${here}) AS count, (COALESCE((SELECT sum(x."grandTotal") FROM "Order" x WHERE x."channel" = 'pos' AND ${here}), 0) - COALESCE((SELECT sum(x."refundAmount") FROM "ReturnRequest" x WHERE x."posShiftId" IS NOT NULL AND ${here}), 0))::float8 AS total, (SELECT count(*)::int FROM "PosShift" WHERE "status" = 'OPEN') AS open`
  return r
}

// ---- On paper ----
// A receipt, already in its language: the customer's, or for someone passing by, whoever's screen it is. `returnId`: the slip of
// a return instead.
export type Slip = { locale: Locale; logo: string | null; name: string; under: string[]; title: string; number: string; facts: [string, string][]; lines: { name: string; detail: string; total: string }[]; totals: [string, string][]; paid: [string, string][]; note: string | null }
export async function receiptOf(id: string, screen: Say, returnId?: string): Promise<Slip | null> {
  const found = await salePage(id), back = returnId ? found?.returns.find(r => r.id === returnId) : null
  if (!found || (returnId && !back)) return null
  const { sale, customer, shift, who } = found, company = await getCompanyProfile(), { t, locale } = customer ? sayTo(customer) : screen, ar = locale === 'ar', money = (n: number) => formatMoney(n, locale)
  const rows = back ? back.items.map(i => ({ ...sale.items.find(l => l.id === i.orderItemId)!, quantity: i.quantity, totalPrice: i.total, discount: 0 })) : sale.items, vat = back ? back.vatAmount : sale.taxTotal, total = back ? back.refundAmount : sale.grandTotal, pays = back ? back.tillPayments : sale.tillPayments
  return { locale, logo: company.logoFile, name: company.legalName || (ar && company.nameAr) || company.name, title: t(back ? 'till.slip.return' : vat ? 'till.slip.tax' : 'till.slip'), number: back?.number ?? sale.orderNumber,
    under: [(ar && company.addressAr) || company.address, company.phone, company.vatNumber && `${t('company.vatNumber')} ${company.vatNumber}`].filter((x): x is string => !!x),
    facts: [[t('common.date'), formatDateTime(back?.createdAt ?? sale.createdAt, locale, company.timeZone)], [t('till.cashier'), who.get((back ?? sale).cashierId ?? '') ?? ''], ...(back ? [[t('till.sale'), sale.orderNumber] as [string, string]] : [[t('till.register'), shift.register.name] as [string, string]]), ...(customer ? [[t('invoices.customer'), customer.name] as [string, string]] : [])],
    lines: rows.map(l => ({ name: l.name, total: money(l.totalPrice + l.discount), detail: `${l.packSize && l.quantity % l.packSize === 0 ? `${l.quantity / l.packSize} ${l.packName}` : qty(t, l.quantity, l.measure)} \u00d7 ${money(l.packSize && l.quantity % l.packSize ? share(l.unitPrice, 1, l.packSize) : l.unitPrice)}` })),
    totals: [...(!back && sale.discountTotal ? [[t('till.discount'), `-${money(sale.discountTotal)}`] as [string, string]] : []), ...(vat ? [[t('invoices.net'), money(total - vat)], [t('invoices.vat', { percent: sale.vatBps / 100 }), money(vat)]] as [string, string][] : []), [t('purchases.total'), money(total)], ...(!back && sale.lbpRate ? [[t('invoices.inPounds'), lbpText(lbpOf(total, sale.lbpRate))], ...(vat ? [[t('invoices.vatPounds'), lbpText(lbpOf(vat, sale.lbpRate))] as [string, string]] : [])] as [string, string][] : [])],
    paid: pays.map(p => { const out = p.amount < 0; return [`${out && !back ? `${t('till.change')}: ` : ''}${t(`till.method.${p.method as Tender}`)}`, p.lbp !== null ? lbpText(Math.abs(p.lbp)) : money(Math.abs(p.amount))] as [string, string] }), note: company.receiptNote }
}
