import { Prisma } from '@prisma/client'
import { sayTo, type Say } from '@/components/paper'
import { companyToday, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { hasFeature } from '@/lib/company/features'
import { couponFor } from '@/lib/codes-server'
import { giftCardFor, sellCard } from '@/lib/gift-cards-server'
import { inUnits } from '@/lib/measures'
import { listPrice } from '@/lib/list-price'
import { MAX_CENTS, formatMoney } from '@/lib/money'
import { earns, pointsOf } from '@/lib/points-server'
import { clockIn, promote, type Cut } from '@/lib/promotions'
import { promosNow } from '@/lib/promotions-server'
import { creditSale, sellerOf } from '@/lib/salespeople-server'
import { knownRule, readRule, readScale, weigh } from '@/lib/scale-labels'
import { MAX_AMOUNT } from '@/lib/payables'
import { hashPassword, verifyPassword } from '@/lib/password'
import { ITS_PEOPLE, cleanPermissions, hasPermission, permissionsFor } from '@/lib/permissions'
import { pricesFor } from '@/lib/price-lists'
import { db } from '@/lib/prisma'
import { MAX_LBP, MAX_RATE, MIN_RATE } from '@/lib/receivables'
import { holdCustomer, linePrices, owedBy, receivePayment, type LinePrices } from '@/lib/receivables-server'
import { findItems, type Found } from '@/lib/stock-list'
import { nextShare } from '@/lib/packs'
import { readSerials } from '@/lib/serials'
import { backSerials, outWith, takeSerials, unnumbered } from '@/lib/serials-server'
import { TIMES, lockShelves, moveStock, nextNumber, openLocation, readItem, readQuantity, shelves, sizeName, unitKey, type Tx, type Unit } from '@/lib/stock'
import { CHANGE, MAX_SALE_LINES, MOVEMENTS, TENDERS, backWorth, giveBack, offBy, poundsIn, priceSale, settle, swap, type Off, type Row, type Tender } from '@/lib/till'
import { LATE_METHODS, lateNumber, type Check, type KeptItem } from '@/lib/till-offline'
import { slipCompany, writeSlip, type Slip } from '@/lib/till-slip'
import { userError } from '@/lib/user-error'
import { MAX_VAT, addLines } from '@/lib/vat'
import { VAT, printed } from '@/lib/lists'
import { reasonsOn, taxesIn } from '@/lib/lists-server'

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
// How the shop's scale writes its barcodes, or that it has none.
export async function saveScale(raw: unknown) {
  const rule = readRule(raw)
  await db.companyProfile.update({ where: { id: 1 }, data: { scaleRule: rule ?? Prisma.DbNull } })
  return rule
}
export const scaleRule = async () => (await hasFeature('scale') ? knownRule((await getCompanyProfile()).scaleRule) : null)
const rulesOf = async (tx: Tx) => { const own = await tx.companyProfile.findUniqueOrThrow({ where: { id: 1 } }); return { ...own, tillPoints: own.tillPoints && await hasFeature('points') } }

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
// What went through a drawer: sales with their change, returns, payments on accounts, gift cards sold, and cash put in or taken out.
export type Drawer = { sales: { count: number; total: number; discount: number }; returns: { count: number; total: number }; cards: Record<string, number>; by: Record<string, number>; pounds: number; back: Record<string, number>; accounts: Record<string, number>; moved: { type: string; currency: string; amount: number }[]; usd: number; lbp: number }
export async function drawer(tx: Pick<Tx, '$queryRaw'>, s: { id: string; openingUsd: number; openingLbp: number }): Promise<Drawer> {
  const [kinds, [sales], [returns], accounts, moved, cards] = [
    await tx.$queryRaw<{ method: string; back: boolean; n: number; lbp: number }[]>`SELECT "method", "returnId" IS NOT NULL AS back, sum("amount")::float8 AS n, COALESCE(sum("lbp"), 0)::float8 AS lbp FROM "TillPayment" WHERE "shiftId" = ${s.id} GROUP BY 1, 2`,
    await tx.$queryRaw<{ count: number; total: number; discount: number }[]>`SELECT count(*)::int AS count, COALESCE(sum("grandTotal"), 0)::float8 AS total, COALESCE(sum("discountTotal"), 0)::float8 AS discount FROM "Order" WHERE "posShiftId" = ${s.id}`,
    await tx.$queryRaw<{ count: number; total: number }[]>`SELECT count(*)::int AS count, COALESCE(sum("refundAmount"), 0)::float8 AS total FROM "ReturnRequest" WHERE "posShiftId" = ${s.id}`,
    await tx.$queryRaw<{ method: string; n: number; lbp: number }[]>`SELECT "method", -sum("amount")::float8 AS n, COALESCE(sum("lbp"), 0)::float8 AS lbp FROM "CustomerAccountEntry" WHERE "shiftId" = ${s.id} AND "type" = 'PAYMENT' AND "voidedAt" IS NULL GROUP BY 1`,
    await tx.$queryRaw<{ type: string; currency: string; amount: number }[]>`SELECT "type", "currency", sum("amount")::float8 AS amount FROM "PosCashMovement" WHERE "shiftId" = ${s.id} GROUP BY 1, 2 ORDER BY 1, 2`,
    await tx.$queryRaw<{ method: string; n: number; lbp: number }[]>`SELECT "method", sum("amount")::float8 AS n, COALESCE(sum("lbp"), 0)::float8 AS lbp FROM "GiftCardEntry" WHERE "shiftId" = ${s.id} GROUP BY 1`,
  ]
  const add = (list: number[]) => list.reduce((a, b) => a + b, 0), pick = (back: boolean) => Object.fromEntries(kinds.filter(k => k.back === back).map(k => [k.method, k.n]))
  return { sales, returns, by: pick(false), pounds: add(kinds.filter(k => !k.back).map(k => k.lbp)), back: pick(true), accounts: Object.fromEntries(accounts.map(a => [a.method, a.n])), moved, cards: Object.fromEntries(cards.map(c => [c.method, c.n])),
    usd: s.openingUsd + add([...kinds.filter(k => k.method === 'CASH').map(k => k.n), ...[...accounts, ...cards].filter(a => a.method === 'CASH').map(a => a.n), ...moved.filter(m => m.currency === 'USD').map(m => m.amount)]),
    lbp: s.openingLbp + add([...kinds.map(k => k.lbp), ...[...accounts, ...cards].map(a => a.lbp), ...moved.filter(m => m.currency === 'LBP').map(m => m.amount)]) }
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
export type TillItem = Found & Pick<LinePrices, 'tax' | 'packs' | 'prices'> & { photo: string | null; category: string | null; categories?: string[]; tracked: boolean; weighed?: number }
export const tillCategories = () => db.collection.findMany({ where: { isActive: true, tillHidden: false, products: { some: { product: { status: 'ACTIVE' } } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 60, select: { id: true, name: true } })
export async function tillItems(raw: unknown, customerId: string, locationId: string, category = ''): Promise<TillItem[]> {
  const q = String(raw ?? '').trim(), found = q ? await findItems(q, locationId, true) : await onSale(locationId, category, 60)
  // A whole code always means its own item. Only one that means nothing here is read as the scale's.
  const label = q && !found[0]?.exact ? readScale(q, /^2\d{12}$/.test(q) ? await scaleRule() : null) : null
  if (!label) return dress(found, customerId)
  const items = new Map<string, Found>()
  for (const code of label.codes) for (const f of await findItems(code, locationId, true)) if (f.exact && !f.serial) items.set(unitKey(f), f)
  return weigh(await dress([...items.values()], customerId), label)
}
// What was put first on the till's screen (lib/till-screen-server.ts), then what sells most. `all`: also what has no tile.
const onSale = (locationId: string, category: string, most: number, all = false) => db.$queryRaw<Found[]>`SELECT p."id" AS "productId", v."id" AS "variantId", p."name", v."name" AS size, COALESCE(v."sku", p."sku") AS sku, p."measure", COALESCE(i."quantity", 0)::int AS "onHand", COALESCE(i."quantity" - i."reserved", 0)::int AS free, false AS exact, NULL AS pack
    FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" LEFT JOIN "InventoryItem" i ON i."productId" = p."id" AND i."variantId" IS NOT DISTINCT FROM v."id" AND i."locationId" = ${locationId}
      LEFT JOIN (SELECT x."productId", x."variantId", count(*) AS n FROM "OrderItem" x JOIN "Order" o ON o."id" = x."orderId" WHERE o."channel" = 'pos' AND o."createdAt" > now() - interval '60 days' GROUP BY 1, 2) s ON s."productId" = p."id" AND s."variantId" IS NOT DISTINCT FROM v."id" LEFT JOIN "TillTile" k ON k."productId" = p."id"
    WHERE p."status" = 'ACTIVE' AND (${all} OR k."productId" IS NULL OR k."position" IS NOT NULL) AND (${category} = '' OR EXISTS (SELECT 1 FROM "CollectionProduct" c WHERE c."productId" = p."id" AND c."collectionId" = ${category})) ORDER BY k."position" NULLS LAST, s.n DESC NULLS LAST, (NOT p."trackInventory" OR COALESCE(i."quantity" - i."reserved", 0) > 0) DESC, lower(p."name"), v."name" NULLS FIRST LIMIT ${most}`
// What a tile shows of each item: its prices for this customer, its picture and where it belongs.
async function dress(found: Found[], customerId: string): Promise<TillItem[]> {
  const ids = [...new Set(found.map(f => f.productId))], [prices, own] = await Promise.all([linePrices(customerId, found), db.product.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { id: true, trackInventory: true, serials: true, images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } }, collections: { where: { collection: { isActive: true } }, orderBy: [{ collection: { sortOrder: 'asc' } }, { collection: { name: 'asc' } }], select: { collectionId: true } } } })])
  const priced = new Map(prices.map(p => [unitKey(p), p])), of = new Map(own.map(p => [p.id, p]))
  return found.flatMap(f => { const p = priced.get(unitKey(f)), o = of.get(f.productId); return p && o ? [{ ...f, tax: p.tax, packs: p.packs, prices: p.prices, photo: o.images[0]?.url ?? null, category: o.collections[0]?.collectionId ?? null, categories: o.collections.map(c => c.collectionId), tracked: o.trackInventory, serials: o.serials }] : [] })
}
// Everything on sale, with every barcode, for a till to keep in case the internet goes down. What sells most comes first.
export const MOST_KEPT = 5000
export async function tillList(locationId: string): Promise<KeptItem[]> {
  const found = await onSale(locationId, '', MOST_KEPT, true), ids = [...new Set(found.map(f => f.productId))]
  const [items, own, more, off] = await Promise.all([dress(found, ''), db.$queryRaw<(Unit & { code: string })[]>`SELECT p."id" AS "productId", v."id" AS "variantId", x.code FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p."id" CROSS JOIN LATERAL (VALUES (COALESCE(v."sku", p."sku")), (CASE WHEN v."id" IS NULL THEN p."barcode" ELSE v."barcode" END)) x(code) WHERE p."status" = 'ACTIVE' AND x.code <> ''`,
    db.productBarcode.findMany({ where: { productId: { in: ids } }, select: { code: true, productId: true, variantId: true, pack: { select: { name: true, size: true } } } }), db.tillTile.findMany({ where: { position: null }, select: { productId: true } })]), hidden = new Set(off.map(o => o.productId))
  const codes = new Map<string, KeptItem['codes']>()
  for (const c of [...own.map(o => ({ ...o, pack: null })), ...more]) { const k = unitKey(c), list = codes.get(k) ?? []; list.push({ code: c.code, pack: c.pack }); codes.set(k, list) }
  return items.map(i => ({ ...i, ...(hidden.has(i.productId) ? { hidden: true } : {}), codes: codes.get(unitKey(i)) ?? [] }))
}
type Asked = { unit: ReturnType<typeof readItem>; quantity: number; unitPrice: number; packName: string | null; packSize: unknown; lowered: boolean; serials: string[]; promo: { id: string; cut: number } | null; vatBps: number | null }
function readSale(raw: unknown): Asked[] {
  if (!Array.isArray(raw) || !raw.length) throw userError('till.err.empty')
  if (raw.length > MAX_SALE_LINES) throw userError('invoices.err.tooMany', 400, undefined, { max: MAX_SALE_LINES })
  return (raw as Record<string, unknown>[]).map(l => { const unit = readItem(l), promo = l?.promo as { id?: unknown; cut?: unknown } | null; return { unit, quantity: readQuantity(l?.quantity, 1, unit.measure), unitPrice: whole(l?.unitPrice, 0, MAX_CENTS), packName: l?.pack ? String((l.pack as { name?: unknown }).name ?? '') : null, packSize: (l?.pack as { size?: unknown } | null)?.size, lowered: l?.lowered === true, serials: readSerials(l?.serials), promo: promo?.id ? { id: String(promo.id), cut: whole(promo.cut, 1, MAX_AMOUNT) } : null, vatBps: l?.vatBps == null ? null : whole(l.vatBps, 0, MAX_VAT) } })
}
// The fees the cashier's page showed, with what each came to there.
const readFees = (raw: unknown) => (Array.isArray(raw) ? raw.slice(0, 20) as Record<string, unknown>[] : []).map(f => ({ id: text(f?.id, 64), amount: whole(f?.amount, 0, MAX_AMOUNT), vatBps: whole(f?.vatBps ?? 0, 0, MAX_VAT) }))
function readOff(raw: unknown): Off {
  const x = (raw ?? {}) as { percent?: unknown; amount?: unknown }
  if (x.percent) { const n = Number(x.percent); if (!(n > 0 && n <= 100)) throw userError('invoices.err.discount'); return { percent: n } }
  return x.amount ? { amount: whole(x.amount, 1, MAX_CENTS) } : null
}
export const saleRef = (id: string) => `sale:${id}`, returnRef = (id: string) => `salereturn:${id}`
const pay = (tx: Tx, shiftId: string, of: { orderId: string } | { returnId: string }, rows: Row[], giftCardId: string | null, customerId: string | null) => tx.tillPayment.createMany({ data: rows.map(r => ({ shiftId, ...of, ...r, giftCardId: r.method === 'GIFT_CARD' ? giftCardId : null, pointsOfId: r.method === 'POINTS' ? customerId : null })) })
const cashOut = (rows: Row[]) => ({ usd: -rows.filter(r => r.method === 'CASH').reduce((n, r) => n + r.amount, 0), lbp: -rows.reduce((n, r) => n + (r.lbp ?? 0), 0) })

// A sale made while the internet was down, sent when it was back. The customer paid and left, so it is recorded as it happened, at the
// time it happened, and what no longer matches is written down for a manager to look at (`toCheck`) instead of refused.
type Late = { madeAt: Date; shiftId: string; vatBps: number; included: boolean; step: number }
function readLate(input: Record<string, unknown>): Late | null {
  if (!input.offline) return null
  const x = input.offline as Record<string, unknown>, madeAt = new Date(String(x.madeAt ?? ''))
  // What a till never keeps: these need Erpello at the moment of the sale.
  if (input.customerId || input.coupon || input.giftCard || Object.entries((input.paid ?? {}) as object).some(([m, n]) => n && !LATE_METHODS.some(k => k === m))) throw userError('till.err.late')
  if (Number.isNaN(+madeAt) || !x.shiftId || typeof x.included !== 'boolean') throw userError('error.invalid')
  return { madeAt, shiftId: String(x.shiftId), vatBps: whole(x.vatBps, 0, 5000), included: x.included, step: whole(x.step, 1, 1_000_000) }
}
// `total`, `rate`: what the page showed. A price lowered by hand (`lowered`) and a discount count together: more than the cashier may
// give needs a manager; a discount code needs nobody. Goods leave the register's location.
export async function createSale(actor: Actor, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), asked = readSale(input.lines), wanted = readFees(input.fees), late = readLate(input), byHand = readOff(input.discount), trade = readTrade(input.exchange), change = CHANGE.find(c => c === input.change) ?? 'BOTH', yes = await approval(actor, input.approval), checks: Check[] = [], onDay = await companyToday(), clock = clockIn((await getCompanyProfile()).timeZone, late?.madeAt ?? new Date())
  if (byHand && input.coupon) throw userError('coupons.err.both')
  if (trade && (late || !await hasFeature('exchange'))) throw userError('exchange.err.off', 409)
  const check = (what: Check['what'], vars: Check['vars'] = {}) => { checks.push({ what, vars }) }, usd = (n: number) => formatMoney(n, 'en')
  return db.$transaction(async tx => {
    // Its own shift is held even when it was closed meanwhile, so the same late sale sent twice at once is still one.
    const first = late ? await hold(tx, Prisma.sql`"id" = ${late.shiftId} AND "cashierId" = ${actor.id}`) : await myShift(tx, actor.id)
    if (!first) throw userError('till.err.noShift', 404)
    const same = await tx.order.findUnique({ where: { clientRef } })
    if (same) { if (same.cashierId !== actor.id) throw userError('error.invalid'); return { sale: same, again: true, checks: [], back: null } }
    const shift = first.status === 'OPEN' ? first : await myShift(tx, actor.id)
    if (shift !== first) check('shift', { number: first.number })
    if (trade) await holdTrade(tx, trade.saleId, input.customerId)
    const rules = await rulesOf(tx), now = await currentRate(tx), rate = late ? input.rate as number | null ?? null : now, customer = input.customerId ? await holdCustomer(tx, input.customerId) : null
    if (customer && !customer.active) throw userError('invoices.err.off', 409, undefined, { name: customer.name })
    if (late && rate !== now) {
      if (rate !== null && !await tx.posExchangeRate.count({ where: { lbpPerUsd: whole(rate, MIN_RATE, MAX_RATE) } })) throw userError('till.err.rate', 409)
      check('rate', { was: rate?.toLocaleString('en-US') ?? '\u2013', now: now?.toLocaleString('en-US') ?? '\u2013' })
    }
    const vatBps = late?.vatBps ?? rules.vatBps, vatIncluded = late?.included ?? rules.pricesWithVat
    if (vatBps !== rules.vatBps || vatIncluded !== rules.pricesWithVat) check('vat', { percent: String(vatBps / 100) })
    const coupon = input.coupon ? await couponFor(input.coupon, customer?.id ?? null, onDay, tx) : null, off = coupon?.off ?? byHand, ids = [...new Set(asked.map(l => l.unit.productId))]
    const products = new Map((await tx.product.findMany({ where: { id: { in: ids } }, include: { packs: true, variants: true, tax: true, collections: { where: { collection: { isActive: true } }, select: { collectionId: true } } } })).map(p => [p.id, p])), list = await pricesFor(customer?.id ?? null, ids, tx)
    const taxList = new Map((await taxesIn(tx)).map(x => [x.id, x])), usualTax = taxList.get(VAT)!
    const goods = new Map<string, Unit & { measure: 'PIECE' | 'KG' | 'L' | 'M'; quantity: number; name: string }>()
    const items = asked.map(l => {
      const p = products.get(l.unit.productId), size = p?.variants.find(v => v.id === l.unit.variantId) ?? null
      if (!p || (l.unit.variantId && !size)) throw userError('products.err.gone', 404)
      const name = sizeName(p.name, size?.name ?? null)
      if (p.status !== 'ACTIVE') { if (!late) throw userError('till.err.notOnSale', 409, undefined, { name }); check('notOnSale', { name }) }
      if (!l.unit.variantId && p.variants.length) throw userError('stock.err.item', 409)
      if (p.measure !== l.unit.measure) throw userError('measure.err.changed', 409, undefined, { name: p.name })
      const own = l.packName === null ? null : p.packs.find(k => k.name === l.packName && (!late || k.size === l.packSize)), gone = late && own === undefined
      if (gone) check('pack', { name, pack: l.packName! })
      const found = gone ? { name: l.packName!, size: whole(l.packSize, 2, 1_000_000) } : own
      if (found === undefined || (found && l.quantity % found.size)) throw userError('packs.err.gone', 409, undefined, { name: l.packName! })
      const pack = found && { name: found.name, size: found.size }, usual = gone ? l.unitPrice : listPrice(list, { productId: p.id, variantId: l.unit.variantId, own: size?.price ?? p.basePrice, measure: p.measure }, pack).price
      if (l.lowered ? l.unitPrice > usual : l.unitPrice !== usual) { if (!late) throw userError(l.lowered ? 'till.err.raised' : 'till.err.price', 409, l.lowered ? undefined : 'CHANGED', { name }); check('price', { name, was: usd(l.unitPrice), now: usd(usual) }) }
      // Offline, a price that was right on the till is no discount, even when it is lower than today's.
      const normal = late && (!l.lowered || l.unitPrice > usual) ? l.unitPrice : usual
      if (p.trackInventory) { const key = unitKey(l.unit), g = goods.get(key); if (g) g.quantity += l.quantity; else goods.set(key, { ...l.unit, quantity: l.quantity, name }) }
      // Offline, the VAT the customer was charged stands.
      const tax = p.tax ?? usualTax, today = tax.id === VAT ? vatBps : tax.bps, bps = late ? l.vatBps ?? today : today
      if (bps !== today && !checks.some(c => c.what === 'vat')) check('vat', { percent: String(bps / 100) })
      return { productId: p.id, variantId: l.unit.variantId, name, sku: size?.sku ?? p.sku, measure: p.measure, pack, quantity: l.quantity, unitPrice: l.unitPrice, listPrice: normal, vatBps: bps, taxName: printed(tax) }
    })
    // A promotion that began or ended since the page showed it changes the total, and the cashier looks again. Offline, what the till took off stands.
    const cuts: (Cut | null)[] = promote(items.map((i, n) => ({ ...i, categories: products.get(i.productId)!.collections.map(c => c.collectionId), lowered: asked[n].lowered })), await promosNow(tx), clock)
    if (late) {
      const known = new Map((await tx.promotion.findMany({ where: { id: { in: asked.flatMap(l => l.promo?.id ?? []) } }, select: { id: true, name: true } })).map(p => [p.id, p.name]))
      asked.forEach(({ promo }, n) => {
        if (promo?.id === cuts[n]?.id && promo?.cut === cuts[n]?.cut) return
        if (promo && !known.has(promo.id)) throw userError('error.invalid')
        check('promo', { name: items[n].name, was: usd(promo?.cut ?? 0), now: usd(cuts[n]?.cut ?? 0) }); cuts[n] = promo && { ...promo, name: known.get(promo.id)! }
      })
    }
    const seller = await sellerOf(tx, input.salespersonId, customer ? (await tx.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { salespersonId: true } })).salespersonId : null, !!late)
    const feeRows = new Map((wanted.length ? await tx.fee.findMany({ where: { id: { in: wanted.map(f => f.id) } } }) : []).map(f => [f.id, f]))
    if (feeRows.size !== wanted.length || (wanted.length && !late && !await hasFeature('fees'))) throw userError('smallLists.err.gone', 409, 'CHANGED')
    const fees = wanted.map(w => { const f = feeRows.get(w.id)!, tax = taxList.get(f.taxId ?? VAT)!; if (!f.active && !late) throw userError('smallLists.err.gone', 409, 'CHANGED'); return { row: f, taxName: printed(tax), vatBps: late ? w.vatBps : tax.id === VAT ? vatBps : tax.bps, amount: f.amount, bps: f.bps, ...(late ? { took: w.amount } : {}) } })
    const priced = items.map((i, n) => ({ ...i, cut: cuts[n]?.cut })), sums = priceSale(priced, off, vatIncluded, fees)
    if (late && fees.length) priceSale(priced, off, vatIncluded, fees.map(({ took: _took, ...f }) => f)).fees.forEach((f, n) => { if (f.total !== wanted[n].amount || !fees[n].row.active) check('fee', { name: fees[n].row.name, was: usd(wanted[n].amount), now: usd(fees[n].row.active ? f.total : 0) }) })
    if (coupon && sums.subtotal < (coupon.off.min ?? 0)) throw userError('coupons.err.min', 409, undefined, { code: coupon.code, amount: usd(coupon.off.min!) })
    if (sums.total < 1 || sums.total > MAX_AMOUNT) throw userError('bills.err.total')
    if (sums.total !== input.total) throw userError('invoices.err.changed', 409, 'CHANGED')
    let approvedById: string | null = null
    const given = coupon ? sums.given - sums.discount : sums.given
    if (given > 0 && (!hasPermission(actor, 'pos.discount') || given * 100 > sums.list * rules.tillDiscount)) { if (late && !yes) check('discount', { amount: usd(given) }); else approvedById = need(yes, 'till.err.discount', { amount: usd(given) }) }
    // Why, when the company wants to know. Not asked again of a sale that already happened.
    const reasonId = given > 0 ? optional(input.reasonId, 64) : null, reason = reasonId ? await tx.discountReason.findUnique({ where: { id: reasonId } }) : null
    if (given > 0 && !late && !reason?.active && (await reasonsOn(tx)).length) throw userError('reasons.err.choose', 409, 'REASON')
    const paid = (input.paid ?? {}) as Record<string, unknown>
    // What came back pays first. How much that is worth is looked at again when it is taken back, further down.
    const traded = trade ? Math.min(trade.worth, sums.total) : 0
    const { rows, left } = settle(sums.total - traded, Object.fromEntries(TENDERS.map(m => [m, (paid[m] ?? 0) as number])), { rate, step: late?.step ?? rules.tillStep, change })
    if (!late && rows.some(r => r.method === 'CASH_LBP') && rate !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
    if (left) throw userError('till.err.left', 409, undefined, { amount: usd(left) })
    const byCard = rows.find(r => r.method === 'GIFT_CARD')?.amount ?? 0, gift = byCard ? await giftCardFor(input.giftCard, onDay, tx) : null
    if (gift && gift.left < byCard) throw userError('gifts.err.left', 409, 'CARD', { amount: usd(gift.left) })
    const byPoints = rows.find(r => r.method === 'POINTS')?.amount ?? 0
    if (byPoints) {
      if (!rules.tillPoints) throw userError('points.err.off', 409)
      if (!customer) throw userError('points.err.who')
      if (byPoints < rules.pointsLeast) throw userError('points.err.fewest', 409, undefined, { least: rules.pointsLeast })
      const left = await pointsOf(tx, customer.id)
      if (left < byPoints) throw userError('points.err.few', 409, 'CHANGED', { left })
    }
    const later = rows.find(r => r.method === 'ACCOUNT')?.amount ?? 0
    if (later) {
      if (!customer) throw userError('till.err.who')
      // What they paid ahead is used first. Owing after that is for customers with days to pay or a limit, within it.
      const { owed, ahead } = await owedBy(tx, customer.id), after = owed - ahead + later
      if (after > 0 && (customer.limit ? after > customer.limit : !customer.days)) approvedById = need(yes, 'till.err.later', { name: customer.name, amount: usd(after) })
    }
    if (!late) await holds(tx, shift, cashOut(rows))
    const { locationId } = await tx.posRegister.findUniqueOrThrow({ where: { id: first.registerId } }), id = crypto.randomUUID(), units = [...goods.values()]
    let back: Awaited<ReturnType<typeof takeBack>>['back'] | null = null
    if (trade) {
      // Both sides' shelves at once, so two exchanges the other way round never wait for each other.
      const from = await tx.$queryRaw<{ id: string }[]>`SELECT DISTINCT "inventoryId" AS id FROM "InventoryMovement" WHERE "referenceId" = ${saleRef(trade.saleId)}`, to = units.length ? [...(await shelves(tx, locationId, units)).values()] : []
      await lockShelves(tx, [...new Set([...from.map(f => f.id), ...to])])
      back = (await takeBack(tx, actor, shift, trade.saleId, `${clientRef}-back`, trade.asked, yes, { orderId: id, total: sums.total })).back
      if (byPoints && await pointsOf(tx, customer!.id) < byPoints) throw userError('points.err.few', 409, 'CHANGED', { left: await pointsOf(tx, customer!.id) })
      rows.push({ method: 'EXCHANGE', amount: traded, lbp: null })
    }
    if (units.length) {
      if (!late) await openLocation(tx, locationId)
      const shelf = await shelves(tx, locationId, units), there = late ? await lockShelves(tx, [...shelf.values()]) : null
      // In a late sale a number that is not on this shelf is written on the receipt all the same, for a manager to look at.
      const wrong = (name: string, code: string) => { if (!checks.some(c => c.what === 'serial' && c.vars.name === name && c.vars.code === code)) check('serial', { name, code: code || '\u2013' }) }
      await takeSerials(tx, { ref: saleRef(id), kind: 'SOLD', to: 'SOLD', actorId: actor.id, customerId: customer?.id }, items.flatMap((i, n) => { const inventoryId = shelf.get(unitKey(i)); return inventoryId ? [{ productId: i.productId, variantId: i.variantId, quantity: i.quantity, codes: asked[n].serials, name: i.name, inventoryId }] : [] }), { every: true, ...(late ? { late: wrong } : {}) })
      const spare = late ? await unnumbered(tx, [...shelf.values()]) : null
      const out = units.flatMap(u => {
        const inventoryId = shelf.get(unitKey(u))!, s = there?.get(inventoryId), free = s ? Math.max(0, Math.min(s.quantity - s.reserved, spare?.get(inventoryId) ?? s.quantity)) : u.quantity, n = Math.min(u.quantity, free)
        if (n < u.quantity) check('stock', { name: u.name, count: String(inUnits(u.quantity - n, u.measure)) })
        return n ? [{ inventoryId, delta: -n }] : []
      })
      await moveStock(tx, { type: 'SALE_FULFILLMENT', reason: null, referenceId: saleRef(id), actorId: actor.id, costed: true }, out)
    }
    const today = new Date(), { openedAt } = late ? await tx.posShift.findUniqueOrThrow({ where: { id: first.id }, select: { openedAt: true } }) : { openedAt: today }, at = late ? new Date(Math.min(+today, Math.max(+openedAt, +late.madeAt))) : today
    if (late && Math.abs(+at - +late.madeAt) > 5 * 60_000) check('clock')
    const orderNumber = await nextNumber(tx, 'tillSale', 'S'), most = [...rows].sort((a, b) => b.amount - a.amount)[0].method
    const sale = await tx.order.create({ data: { id, orderNumber, channel: 'pos', userId: customer?.id ?? null, cashierId: actor.id, posShiftId: shift.id, locationId, clientRef, approvedById, currency: rules.currency, lbpRate: rate, vatBps, vatIncluded, subtotal: sums.subtotal, discountTotal: sums.discount, taxTotal: sums.vat, grandTotal: sums.total, notes: optional(input.note, 300),
      couponId: coupon?.id ?? null, couponCode: coupon?.code ?? null, discountReasonId: reason?.id ?? null, givenByHand: given, createdAt: at, ...(late ? { sentAt: today, ...(checks.length ? { toCheck: checks } : {}) } : {}),
      status: 'DELIVERED', fulfillmentStatus: 'FULFILLED', paymentStatus: 'PAID', paymentMethod: most === 'CASH_LBP' ? 'CASH' : most === 'ACCOUNT' || most === 'GIFT_CARD' || most === 'POINTS' || most === 'EXCHANGE' ? 'WALLET' : most,
      items: { create: [...items.map(({ pack, ...i }, n) => ({ ...i, position: n, serials: asked[n].serials, packName: pack?.name ?? null, packSize: pack?.size ?? null, discount: sums.lines[n].discount, totalPrice: sums.lines[n].total, vatAmount: sums.lines[n].vatAmount, promotionId: cuts[n]?.id ?? null, promoName: cuts[n]?.name ?? null, promoOff: cuts[n]?.cut ?? 0 })),
        ...fees.map((f, n) => ({ position: items.length + n, feeId: f.row.id, name: f.row.name, sku: '', quantity: 1, unitPrice: sums.fees[n].total, totalPrice: sums.fees[n].total, vatBps: f.vatBps, vatAmount: sums.fees[n].vatAmount, taxName: f.taxName }))] } } })
    await pay(tx, shift.id, { orderId: id }, rows, gift?.id ?? null, customer?.id ?? null)
    await creditSale(tx, seller, { orderId: id })
    const points = customer && rules.tillPoints ? earns(sums.total - byPoints, rules.pointsPerDollar) : 0
    if (points) await tx.pointEntry.create({ data: { customerId: customer!.id, type: 'EARNED', points, orderId: id, actorId: actor.id } })
    if (later) await tx.customerAccountEntry.create({ data: { type: 'CHARGE', userId: customer!.id, orderId: id, shiftId: shift.id, amount: later, currency: rules.currency, onDay: readDay(onDay)!, reference: orderNumber, actorId: actor.id, approvedById, clientRef: `sale:${id}` } })
    return { again: false, sale, checks, back }
  }, TIMES)
}
// An exchange: what comes back of an earlier sale, in the new one. `total` in it is what the page showed those goods are worth.
function readTrade(raw: unknown) {
  if (!raw) return null
  const x = raw as Record<string, unknown>
  return { saleId: text(x.saleId, 64), worth: whole(x.total, 1, MAX_AMOUNT), asked: readBack(x) }
}
// Held in the order every save at the till uses: the earlier sale, then both customers.
async function holdTrade(tx: Tx, saleId: string, customerId: unknown) {
  const [was] = await tx.$queryRaw<{ who: string | null }[]>`SELECT "userId" AS who FROM "Order" WHERE "id" = ${saleId} AND "channel" = 'pos' FOR UPDATE`
  if (!was) throw userError('till.err.noSale', 404)
  for (const id of [...new Set([was.who, customerId])].filter((v): v is string => typeof v === 'string' && !!v).sort()) await holdCustomer(tx, id)
}
// What can come back of a sale, found by the number on its receipt.
export async function tradeOf(raw: unknown) {
  const q = text(raw, 40), late = /^OFF-[0-9A-Z]{6}$/i.test(q) ? q.slice(4).toLowerCase() : '', n = /^(S-)?\d{1,9}$/i.test(q) ? `S-${q.replace(/\D/g, '').padStart(5, '0')}` : ''
  const [sale] = late || n ? await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Order" WHERE "channel" = 'pos' AND ("orderNumber" = ${n} OR (${late} <> '' AND "sentAt" IS NOT NULL AND right("clientRef", 6) = ${late})) LIMIT 1` : [], x = sale ? await returnable(sale.id) : null
  if (!x) throw userError('till.err.noSale', 404)
  swap(1, 1, 'CASH', x.moved, { rate: null, step: 1 })
  const lines = x.lines.filter(l => l.left > 0), out = await outWith(saleRef(x.sale.id))
  if (!lines.length || x.left <= 0) throw userError('credits.err.nothing', 409)
  return { saleId: x.sale.id, number: x.sale.orderNumber, vatIncluded: x.sale.vatIncluded, lines: lines.map(l => ({ id: l.id, name: l.name, quantity: l.quantity, totalPrice: l.totalPrice, vatAmount: l.vatAmount, measure: l.measure, left: l.left, goods: !!l.productId, out: l.productId ? out.get(unitKey({ productId: l.productId, variantId: l.variantId })) ?? [] : [] })) }
}
// A sale kept on a till that Erpello could not record is taken off that till only with a manager's yes. The activity log keeps what it was.
export async function dropLate(actor: Actor, input: Record<string, unknown>) {
  const approvedById = need(await approval(actor, input.approval), 'till.err.drop'), lines = (Array.isArray(input.lines) ? input.lines.slice(0, MAX_SALE_LINES) as Record<string, unknown>[] : []).map(l => `${Number(l?.quantity) || 0} \u00d7 ${text(l?.name, 120)}`)
  return { clientRef: refOf(input.clientRef), total: whole(input.total, 0, MAX_AMOUNT), madeAt: text(input.madeAt, 40), lines, approvedById }
}
// A gift card sold at this till.
export const sellGiftCard = (actor: Actor, input: Record<string, unknown>) => sellCard(actor.id, input, tx => myShift(tx, actor.id), tx => currentRate(tx))

// ---- Returns ----
// Chosen quantities of a sale come back, worth what was paid for them. `goods`: back on the shelf they left; otherwise damaged, and
// a loss. Worth as much as the company's limit or more, it needs a manager.
export async function createReturn(actor: Actor, saleId: string, input: Record<string, unknown>) {
  const clientRef = refOf(input.clientRef), asked = readBack(input), yes = await approval(actor, input.approval)
  return db.$transaction(async tx => {
    const shift = await myShift(tx, actor.id), same = await tx.returnRequest.findUnique({ where: { clientRef } })
    if (same) { if (same.cashierId !== actor.id) throw userError('error.invalid'); return { back: same, again: true } }
    return { again: false, ...await takeBack(tx, actor, shift, saleId, clientRef, asked, yes) }
  }, TIMES)
}
type Back = ReturnType<typeof readBack>
function readBack(input: Record<string, unknown>) {
  const reason = text(input.reason, 300), method = TENDERS.find(m => m === input.method)
  if (reason.length < 3) throw userError('receive.err.reason')
  if (!method) throw userError('bills.err.method')
  const wanted = (Array.isArray(input.lines) ? input.lines.slice(0, MAX_SALE_LINES) as Record<string, unknown>[] : []).map(l => ({ id: String(l?.id ?? ''), quantity: readQuantity(l?.quantity, 0, 'KG'), goods: l?.goods === true, serials: readSerials(l?.serials) })).filter(l => l.quantity)
  if (!wanted.length || new Set(wanted.map(l => l.id)).size !== wanted.length) throw userError('credits.err.nothing')
  return { reason, method, wanted, total: input.total, rate: input.rate }
}
// `into`: the new sale it pays for, in an exchange, and what that comes to.
async function takeBack(tx: Tx, actor: Actor, shift: Shift, saleId: string, clientRef: string, input: Back, yes: Yes, into?: { orderId: string; total: number }) {
  const { reason, method, wanted } = input
  await tx.$queryRaw`SELECT 1 AS ok FROM "Order" WHERE "id" = ${saleId} FOR UPDATE`
  const found = await returnable(saleId, tx)
  if (!found) throw userError('till.err.noSale', 404)
  const { sale } = found, rules = await rulesOf(tx), rate = await currentRate(tx), customer = sale.userId ? await holdCustomer(tx, sale.userId) : null
  const items = wanted.map(w => {
    const l = found.lines.find(x => x.id === w.id)
    if (!l) throw userError('error.invalid')
    if (w.quantity > l.left) throw userError('bills.err.left', 409, undefined, { name: l.name, left: inUnits(l.left, l.measure) })
    // A fee is given back, but there is nothing to put on a shelf.
    return { ...w, goods: w.goods && l.productId !== null, line: { ...l, productId: l.productId ?? '' }, ...backWorth(l, l.quantity - l.left, w.quantity) }
  }), sums = addLines(items, sale.vatIncluded), value = sums.total
  if (!value) throw userError('credits.err.free')
  if (value !== input.total) throw userError('invoices.err.changed', 409, 'CHANGED')
  const approvedById = value >= rules.tillReturn ? need(yes, 'till.err.return', { amount: formatMoney(value, 'en') }) : null
  if (method === 'CASH_LBP' && rate !== input.rate) throw userError('till.err.rate', 409, 'CHANGED')
  const how = { rate, step: rules.tillStep }, traded = into ? swap(value, into.total, method, found.moved, how) : null, rows = traded?.rows ?? giveBack(value, method, found.moved, how), onAccount = -(rows.find(r => r.method === 'ACCOUNT')?.amount ?? 0), giftCardId = rows.some(r => r.method === 'GIFT_CARD') ? sale.tillPayments.find(p => p.giftCardId)!.giftCardId : null
  if (onAccount && !customer) throw userError('till.err.who')
  if (giftCardId) { await tx.$queryRaw`SELECT 1 AS ok FROM "GiftCard" WHERE "id" = ${giftCardId} FOR UPDATE`; if ((await tx.giftCard.findUniqueOrThrow({ where: { id: giftCardId } })).closedAt) throw userError('gifts.err.closed', 409) }
  await holds(tx, shift, cashOut(rows))
  const id = crypto.randomUUID(), number = await nextNumber(tx, 'tillReturn', 'R'), good = new Map<string, number>()
  for (const i of items) if (i.goods) { const k = unitKey(i.line); good.set(k, (good.get(k) ?? 0) + i.quantity) }
  // Only what this sale took out can come back, to the shelf it left.
  const took = good.size ? await tx.$queryRaw<(Unit & { inventoryId: string })[]>`SELECT DISTINCT i."productId", i."variantId", i."id" AS "inventoryId" FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" WHERE m."referenceId" = ${saleRef(saleId)}` : []
  const put = took.flatMap(m => (good.has(unitKey(m)) ? [{ inventoryId: m.inventoryId, delta: good.get(unitKey(m))! }] : []))
  if (put.length) await moveStock(tx, { type: 'RETURN', reason, referenceId: returnRef(id), actorId: actor.id, costed: true }, put)
  const onto = new Map(took.map(m => [unitKey(m), m.inventoryId]))
  await backSerials(tx, saleRef(saleId), { ref: returnRef(id), kind: 'BACK', actorId: actor.id, note: reason }, items.filter(i => i.line.productId).map(i => ({ productId: i.line.productId, variantId: i.line.variantId, quantity: i.quantity, codes: i.serials, name: i.line.name, onto: i.goods ? onto.get(unitKey(i.line)) ?? null : null })))
  const back = await tx.returnRequest.create({ data: { id, number, orderId: saleId, customerId: sale.userId, status: 'REFUNDED', reason, refundAmount: value, vatAmount: sums.vat, restock: put.length > 0, locationId: put.length ? sale.locationId : null, receivedAt: new Date(), refundedAt: new Date(), posShiftId: shift.id, cashierId: actor.id, approvedById, clientRef, exchangeOrderId: into?.orderId ?? null,
    items: { create: items.map(i => ({ orderItemId: i.id, productId: i.line.productId || null, variantId: i.line.variantId, quantity: i.quantity, condition: !i.line.productId ? null : i.goods ? 'SELLABLE' : 'DAMAGED', total: i.total, vatAmount: i.vatAmount })) } } })
  await pay(tx, shift.id, { returnId: id }, rows, giftCardId, sale.userId)
  // What it had earned goes with it, as far as the customer still has it.
  const earned = await tx.pointEntry.findUnique({ where: { orderId: saleId } }), taken = earned ? Math.min(nextShare(earned.points, sale.grandTotal - found.left, value, sale.grandTotal), await pointsOf(tx, earned.customerId)) : 0
  if (taken > 0) await tx.pointEntry.create({ data: { customerId: earned!.customerId, type: 'BACK', points: -taken, returnId: id, actorId: actor.id } })
  if (onAccount) await tx.customerAccountEntry.create({ data: { type: 'REFUND', userId: customer!.id, orderId: saleId, returnId: id, shiftId: shift.id, amount: -onAccount, currency: sale.currency, onDay: readDay(await companyToday())!, reference: number, note: reason, actorId: actor.id, approvedById, clientRef: `return:${id}` } })
  await tx.heldReturn.updateMany({ where: { orderId: saleId, status: 'HELD' }, data: { status: 'DONE', endedAt: new Date(), endedById: actor.id, returnId: id } })
  await tx.order.update({ where: { id: saleId }, data: { paymentStatus: value === found.left ? 'REFUNDED' : 'PARTIALLY_REFUNDED' } })
  return { back }
}
// A sale with what of it can still come back. `moved`: how it was paid, less what was given back already.
export async function returnable(id: string, tx: Tx | typeof db = db) {
  const sale = await tx.order.findFirst({ where: { id, channel: 'pos' }, include: { items: { orderBy: [{ position: 'asc' }, { id: 'asc' }] }, tillPayments: { orderBy: [{ createdAt: 'asc' }, { amount: 'desc' }] }, points: { select: { points: true } }, exchangeOf: { select: { number: true, orderId: true, order: { select: { orderNumber: true } } } }, discountReason: { select: { name: true } }, heldReturns: { where: { status: 'HELD' } }, credit: { select: { salesperson: { select: { id: true, name: true } } } } } })
  if (!sale) return null
  const returns = await tx.returnRequest.findMany({ where: { orderId: id }, orderBy: { createdAt: 'asc' }, include: { items: true, tillPayments: true, exchange: { select: { id: true, orderNumber: true } } } }), gone = new Map<string, number>()
  for (const r of returns) for (const i of r.items) gone.set(i.orderItemId, (gone.get(i.orderItemId) ?? 0) + i.quantity)
  return { sale, returns, lines: sale.items.map(l => ({ ...l, left: l.quantity - (gone.get(l.id) ?? 0) })), left: sale.grandTotal - returns.reduce((n, r) => n + r.refundAmount, 0), moved: [...sale.tillPayments, ...returns.flatMap(r => r.tillPayments)].map(p => ({ method: p.method, amount: p.amount })) }
}

// A customer pays what they owe, or a deposit, into this drawer.
export async function payAtTill(actor: Actor, input: Record<string, unknown>) {
  if (!TENDERS.some(m => m === input.method && m !== 'ACCOUNT' && m !== 'GIFT_CARD' && m !== 'POINTS')) throw userError('bills.err.method')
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
export type SaleRow = { id: string; number: string; at: Date; cashier: string | null; customer: string | null; register: string; items: number; total: number; returned: number; late: boolean; check: boolean }
// `cashierId`: only theirs; a whole receipt number finds anyone's, to take something back.
export async function saleList(input: { q: string; cashierId: string; shiftId?: string; check?: boolean; page: number; size: number }) {
  const { q, cashierId } = input, late = /^OFF-[0-9A-Z]{6}$/i.test(q) ? q.slice(4).toLowerCase() : '-', number = /^(S-)?\d{1,9}$/i.test(q) ? `S-${q.replace(/\D/g, '').padStart(5, '0')}` : ''
  const from = Prisma.sql`FROM "Order" o JOIN "PosShift" s ON s."id" = o."posShiftId" JOIN "PosRegister" r ON r."id" = s."registerId" LEFT JOIN "User" u ON u."id" = o."cashierId" LEFT JOIN "Customer" c ON c."id" = o."userId"
    WHERE o."channel" = 'pos' AND (NOT ${input.check ?? false} OR o."toCheck" IS NOT NULL) AND (${input.shiftId ?? ''} = '' OR o."posShiftId" = ${input.shiftId ?? ''}) AND (o."orderNumber" = ${number} OR (o."sentAt" IS NOT NULL AND right(o."clientRef", 6) = ${late}) OR ((${cashierId} = '' OR o."cashierId" = ${cashierId}) AND (${q} = '' OR strpos(lower(COALESCE(c."name", '')), lower(${q})) > 0 OR strpos(lower(COALESCE(u."name", '')), lower(${q})) > 0)))`
  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const rows = await db.$queryRaw<SaleRow[]>`SELECT o."id", o."orderNumber" AS number, o."createdAt" AS at, u."name" AS cashier, c."name" AS customer, r."name" AS register, (SELECT count(*)::int FROM "OrderItem" i WHERE i."orderId" = o."id") AS items, o."grandTotal" AS total, COALESCE((SELECT sum(x."refundAmount") FROM "ReturnRequest" x WHERE x."orderId" = o."id"), 0)::int AS returned, o."sentAt" IS NOT NULL AS late, o."toCheck" IS NOT NULL AS check
    ${from} ORDER BY o."createdAt" DESC, o."id" LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows, total: n, page, pages }
}
export async function salePage(id: string) {
  const found = await returnable(id)
  if (!found) return null
  const { sale, returns } = found, [customer, shift, who, out] = await Promise.all([sale.userId ? db.customer.findUnique({ where: { id: sale.userId } }) : null, db.posShift.findUniqueOrThrow({ where: { id: sale.posShiftId! }, include: { register: { include: { location: true } } } }), names([sale.cashierId, sale.approvedById, ...returns.flatMap(r => [r.cashierId, r.approvedById])]), outWith(saleRef(id))])
  return { ...found, customer, shift, who, out }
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
export type { Slip }
export async function receiptOf(id: string, screen: Say, returnId?: string): Promise<Slip | null> {
  const found = await salePage(id), back = returnId ? found?.returns.find(r => r.id === returnId) : null
  if (!found || (returnId && !back)) return null
  const { sale, customer, shift, who } = found, say = customer ? sayTo(customer) : screen, { t } = say, late = !back && sale.sentAt && sale.clientRef ? lateNumber(sale.clientRef) : ''
  return writeSlip(say, slipCompany(await getCompanyProfile()), { back: !!back, number: back?.number ?? sale.orderNumber, at: back?.createdAt ?? sale.createdAt, discount: sale.discountTotal, code: sale.couponCode, total: back ? back.refundAmount : sale.grandTotal, vat: back ? back.vatAmount : sale.taxTotal, included: sale.vatIncluded, rate: sale.lbpRate, paid: back ? back.tillPayments : sale.tillPayments,
    facts: [[t('till.cashier'), who.get((back ?? sale).cashierId ?? '') ?? ''], back ? [t('till.sale'), sale.orderNumber] : [t('till.register'), shift.register.name], ...(!back && sale.exchangeOf ? [[t('till.exchange'), sale.exchangeOf.order.orderNumber] as [string, string]] : []), ...(late ? [[t('till.late.number'), late] as [string, string]] : []), ...(customer ? [[t('invoices.customer'), customer.name] as [string, string]] : [])], points: back ? 0 : sale.points?.points ?? 0,
    lines: back ? back.items.map(i => ({ ...sale.items.find(l => l.id === i.orderItemId)!, serials: [], quantity: i.quantity, totalPrice: i.total, vatAmount: i.vatAmount, discount: 0 })) : sale.items })
}
