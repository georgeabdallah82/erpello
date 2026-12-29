import { Prisma } from '@prisma/client'
import { companyToday, day, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { inUnits } from '@/lib/measures'
import { listPrice } from '@/lib/list-price'
import { MAX_CENTS, formatMoney } from '@/lib/money'
import { nextShare, share, type Pack } from '@/lib/packs'
import { MAX_AMOUNT, SOON_DAYS, addDays, type BillStatus, type BillView } from '@/lib/payables'
import { pricesFor } from '@/lib/price-lists'
import { db } from '@/lib/prisma'
import { GIVE_BACK_METHODS, MAX_LBP, MAX_LINES, MAX_RATE, MIN_RATE, RECEIVE_METHODS, centsOf, lineAmounts, runAccount } from '@/lib/receivables'
import { TIMES, moveStock, nextNumber, openLocation, readItem, readQuantity, shelves, sizeName, unitKey, type Tx, type Unit } from '@/lib/stock'
import { creditSale, sellerOf } from '@/lib/salespeople-server'
import { readSerials } from '@/lib/serials'
import { backSerials, outWith, takeSerials } from '@/lib/serials-server'
import { userError } from '@/lib/user-error'
import { addLines } from '@/lib/vat'
import { EXEMPT, VAT, printed } from '@/lib/lists'
import { taxesIn } from '@/lib/lists-server'

// What customers are invoiced, pay and owe (docs/decisions/020-invoices.md). The customer's account (CustomerAccountEntry) is the
// one place a balance comes from: an invoice puts its total on it; payments, credit notes and write-offs take it off.
// Every write first holds the customer, so two people selling to one customer are taken one after the other. A save
// carries a `clientRef` made by the page: sent twice, it makes one record. The database itself refuses deleting any of
// these or changing their money.
export const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
export const optional = (raw: unknown, max: number) => text(raw, max) || null
export const refOf = (raw: unknown) => { const r = text(raw, 80); if (!/^[\w-]{8,80}$/.test(r)) throw userError('error.invalid'); return r }
function cents(raw: unknown, min = 1, max = MAX_AMOUNT) {
  if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > max) throw userError('bills.err.amount')
  return raw as number
}
export const reasonOf = (raw: unknown) => { const reason = text(raw, 200); if (reason.length < 3) throw userError('receive.err.reason'); return reason }
async function pastDay(raw: unknown) {
  const today = await companyToday(), on = readDay(raw) ?? readDay(today)!
  if (day(on) > today) throw userError('bills.err.future')
  return on
}
export async function openMonth(tx: Tx, on: Date) {
  const month = day(on).slice(0, 7)
  if (await tx.accountingPeriodClose.findUnique({ where: { month } })) throw userError('purchases.err.closed', 409, undefined, { month })
}
// Held until this save ends. Taken before any shelf, always in that order.
export async function holdCustomer(tx: Tx, id: unknown) {
  const [found] = await tx.$queryRaw<{ id: string; name: string; active: boolean; limit: number; days: number }[]>`SELECT c."id", c."name", c."active", COALESCE(a."creditLimit", 0) AS limit, COALESCE(a."termsDays", 0) AS days FROM "Customer" c LEFT JOIN "CustomerAccount" a ON a."userId" = c."id" WHERE c."id" = ${String(id ?? '')} FOR NO KEY UPDATE OF c`
  return found ?? (() => { throw userError('customers.err.gone', 404) })()
}

// ---- What is paid ----
// Money that names an invoice pays that one first. What is left of it, and all other money, pays the oldest first. Whatever
// remains is money paid ahead. A voided entry counts for nothing. `customerId`: only theirs, or '' for everyone's.
export const PAID = (customerId = '') => Prisma.sql`(WITH live AS (SELECT * FROM "CustomerAccountEntry" WHERE "voidedAt" IS NULL AND (${customerId} = '' OR "userId" = ${customerId})),
  named AS (SELECT p."invoiceId", sum(-p."amount") AS n FROM live p WHERE p."amount" < 0 AND p."invoiceId" IS NOT NULL GROUP BY 1),
  charge AS (SELECT c."id", c."userId", c."invoiceId", c."amount", c."onDay", c."createdAt", LEAST(c."amount", CASE WHEN c."type" = 'CHARGE' THEN COALESCE(n.n, 0) ELSE 0 END) AS own FROM live c LEFT JOIN named n ON n."invoiceId" = c."invoiceId" WHERE c."amount" > 0),
  pool AS (SELECT p."userId", sum(-p."amount") - COALESCE((SELECT sum(c.own) FROM charge c WHERE c."userId" = p."userId"), 0) AS n FROM live p WHERE p."amount" < 0 GROUP BY 1),
  queue AS (SELECT c.*, COALESCE(sum(c."amount" - c.own) OVER (PARTITION BY c."userId" ORDER BY c."onDay", c."createdAt", c."id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM charge c)
  SELECT q."id", q."userId", q."invoiceId", q."amount", q."onDay", (q.own + GREATEST(0, LEAST(q."amount" - q.own, COALESCE(p.n, 0) - q.before)))::bigint AS paid FROM queue q LEFT JOIN pool p ON p."userId" = q."userId")`
export async function owedBy(tx: Pick<Tx, '$queryRaw'>, customerId: string) {
  const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT COALESCE(sum("amount"), 0)::bigint AS n FROM "CustomerAccountEntry" WHERE "userId" = ${customerId} AND "voidedAt" IS NULL`
  return { owed: Math.max(0, Number(n)), ahead: Math.max(0, -Number(n)) }
}

// ---- Invoices ----
// What a customer pays for each item, by the piece and by each of its packs, to fill in the lines of an invoice.
// `tax`: the product's, 'vat' for the company's usual one.
export type LinePrices = Unit & { tax: string; packs: Pack[]; prices: { size: number | null; price: number }[] }
export async function linePrices(customerId: string, units: Unit[]): Promise<LinePrices[]> {
  const ids = [...new Set(units.map(u => u.productId))], [list, products] = await Promise.all([pricesFor(customerId || null, ids), db.product.findMany({ where: { id: { in: ids } }, select: { id: true, basePrice: true, taxId: true, measure: true, packs: { select: { name: true, size: true }, orderBy: { size: 'asc' } }, variants: { select: { id: true, price: true } } } })])
  return units.flatMap(u => {
    const p = products.find(x => x.id === u.productId), v = p?.variants.find(x => x.id === u.variantId)
    if (!p || (u.variantId && !v)) return []
    const item = { ...u, own: v?.price ?? p.basePrice, measure: p.measure }
    return [{ ...u, tax: p.taxId ?? VAT, packs: p.packs, prices: [null, ...p.packs].map(k => ({ size: k?.size ?? null, price: listPrice(list, item, k).price })) }]
  })
}
// `salespersonId`: who usually sells to them.
export type FoundCustomer = { salespersonId?: string | null; id: string; name: string; code: string; phone: string | null; days: number; owed: number; address?: string }
export async function findCustomers(raw: unknown, id = ''): Promise<FoundCustomer[]> {
  const q = String(raw ?? '').trim().slice(0, 120), digits = q.replace(/\D/g, '').replace(/^0+/, '')
  if (!id && q.length < 2) return []
  const rows = await db.$queryRaw<(Omit<FoundCustomer, 'owed'> & { owed: bigint })[]>`SELECT c."id", c."name", c."code", c."phone", c."salespersonId", COALESCE(a."termsDays", 0) AS days, COALESCE((SELECT sum(e."amount") FROM "CustomerAccountEntry" e WHERE e."userId" = c."id" AND e."voidedAt" IS NULL), 0)::bigint AS owed
    FROM "Customer" c LEFT JOIN "CustomerAccount" a ON a."userId" = c."id" WHERE c."active" AND CASE WHEN ${id} <> '' THEN c."id" = ${id} ELSE strpos(lower(c."name"), lower(${q})) > 0 OR lower(c."code") = lower(${q}) OR (length(${digits}) >= 4 AND strpos(COALESCE(c."phoneKey", ''), ${digits}) > 0) END
    ORDER BY lower(c."name"), c."id" LIMIT 25`
  return rows.map(r => ({ ...r, owed: Number(r.owed) }))
}
export type RawLine = { unit: ReturnType<typeof readItem> | null; description: string; quantity: number; unitPrice: number; packName: string | null; packSize: number | null; discountBps: number; tax: string; serials: string[] }
export function readLines(raw: unknown): RawLine[] {
  if (!Array.isArray(raw) || !raw.length) throw userError('invoices.err.empty')
  if (raw.length > MAX_LINES) throw userError('invoices.err.tooMany', 400, undefined, { max: MAX_LINES })
  return (raw as Record<string, unknown>[]).map(l => {
    const unit = l?.productId ? readItem(l) : null, description = text(l?.description, 200), pack = (l?.pack ?? null) as { name?: unknown; size?: unknown } | null, off = l?.discountPercent == null || l.discountPercent === '' ? 0 : Number(l.discountPercent), discountBps = Math.round(off * 100)
    if (!unit && !description) throw userError('bills.err.description')
    if (!Number.isFinite(off) || discountBps < 0 || discountBps > 10_000 || Math.abs(discountBps - off * 100) > 1e-6) throw userError('invoices.err.discount')
    return { unit, description, quantity: readQuantity(l?.quantity, 1, unit?.measure), unitPrice: cents(l?.unitPrice, 0, MAX_CENTS), packName: unit && pack ? String(pack.name ?? '') : null, packSize: unit && pack ? Number(pack.size) : null, discountBps, tax: l?.tax ? text(l.tax, 64) : l?.vat === true ? VAT : EXEMPT, serials: readSerials(l?.serials) }
  })
}
export function readMoney(input: Record<string, unknown>) {
  const method = RECEIVE_METHODS.find(m => m === input.method)
  if (!method) throw userError('bills.err.method')
  if (method !== 'CASH_LBP') return { method, amount: cents(input.amount), lbp: null, rate: null }
  const lbp = input.lbp as number, rate = input.rate as number
  if (!Number.isInteger(lbp) || lbp < 1 || lbp > MAX_LBP) throw userError('bills.err.amount')
  if (!Number.isInteger(rate) || rate < MIN_RATE || rate > MAX_RATE) throw userError('receive.err.rate')
  return { method, amount: cents(centsOf(lbp, rate)), lbp, rate }
}
export const writePayment = async (tx: Tx, actorId: string | null, p: { userId: string; invoiceId: string | null; onDay: Date; currency: string; clientRef: string; shiftId?: string | null; reference?: unknown; note?: unknown } & ReturnType<typeof readMoney>) =>
  tx.customerAccountEntry.create({ data: { type: 'PAYMENT', number: await nextNumber(tx, 'customerPayment', 'RCT'), userId: p.userId, invoiceId: p.invoiceId, amount: -p.amount, currency: p.currency, method: p.method, lbp: p.lbp, rate: p.rate, shiftId: p.shiftId, onDay: p.onDay, reference: optional(p.reference, 60), note: optional(p.note, 500), actorId, clientRef: p.clientRef } })
export const invoiceRef = (id: string) => `invoice:${id}`, creditRef = (id: string) => `creditnote:${id}`
export const together = (rows: (Unit & { measure: string; quantity: number })[]) => {
  const sums = new Map<string, Unit & { quantity: number }>()
  for (const { productId, variantId, quantity } of rows) { const s = sums.get(unitKey({ productId, variantId })); if (s) s.quantity += quantity; else sums.set(unitKey({ productId, variantId }), { productId, variantId, quantity }) }
  return [...sums.values()]
}

// What was typed, checked against the products and worked out: the lines, and which of them are goods kept in stock.
// `vatBps`: the company's usual VAT.
export async function priceLines(tx: Tx, raw: RawLine[], vatBps: number, vatIncluded: boolean) {
  const taxes = new Map((await taxesIn(tx)).map(x => [x.id, x]))
  const products = new Map((await tx.product.findMany({ where: { id: { in: raw.flatMap(l => l.unit?.productId ?? []) } }, select: { id: true, name: true, measure: true, trackInventory: true, packs: true, variants: { select: { id: true, name: true } } } })).map(p => [p.id, p])), goods: (Unit & { measure: string; quantity: number })[] = []
  const lines = raw.map((l, position) => {
    const tax = taxes.get(l.tax)
    if (!tax) throw userError('error.invalid')
    const own = { position, quantity: l.quantity, unitPrice: l.unitPrice, discountBps: l.discountBps, vatBps: tax.id === VAT ? vatBps : tax.bps, taxId: tax.id, taxName: printed(tax) }
    if (!l.unit) return { ...own, description: l.description, productId: null, variantId: null, packName: null, packSize: null, measure: 'PIECE', ...lineAmounts({ ...own, pack: null, measure: 'PIECE' }, vatIncluded) }
    const p = products.get(l.unit.productId), size = p?.variants.find(v => v.id === l.unit!.variantId) ?? null
    if (!p || (l.unit.variantId && !size)) throw userError('products.err.gone', 404)
    if (!l.unit.variantId && p.variants.length) throw userError('stock.err.item', 409)
    if (p.measure !== l.unit.measure) throw userError('measure.err.changed', 409, undefined, { name: p.name })
    const pack = l.packName === null ? null : p.packs.find(k => k.name === l.packName && k.size === l.packSize)
    if (pack === undefined) throw userError('packs.err.gone', 409, undefined, { name: l.packName! })
    if (pack && l.quantity % pack.size) throw userError('error.invalid')
    const item = { productId: p.id, variantId: l.unit.variantId, measure: p.measure }
    if (p.trackInventory) goods.push({ ...item, quantity: l.quantity })
    return { ...own, ...item, description: sizeName(p.name, size?.name ?? null), packName: pack?.name ?? null, packSize: pack?.size ?? null, ...lineAmounts({ ...own, pack, measure: p.measure }, vatIncluded) }
  })
  return { lines, goods }
}
// `after`: what they would owe. More than they may is asked about, not blocked.
export function withinLimit(customer: { name: string; limit: number }, after: number, anyway: unknown) {
  if (customer.limit && after > customer.limit && anyway !== true) throw userError('invoices.err.limit', 409, 'OVER_LIMIT', { name: customer.name, limit: formatMoney(customer.limit, 'en'), owed: formatMoney(after, 'en') })
}
// The invoice itself, the goods it takes and what the customer owes for it. The customer is held already.
type Made = { currency: string; vatBps: number; vatIncluded: boolean; total: number; vat: number; lines: { position: number; description: string; productId: string | null; variantId: string | null; packName: string | null; packSize: number | null; measure: string; quantity: number; unitPrice: number; discountBps: number; vatBps: number; taxName: string | null; vatAmount: number; total: number; serials: string[] }[]; goods: (Unit & { measure: string; quantity: number })[]; locationId: unknown; issuedOn: Date; dueOn: Date | null; lbpRate: number | null; reference: string | null; notes: string | null; clientRef: string; paid: ReturnType<typeof readMoney> | null; seller: { id: string; commissionBps: number } | null; kind?: 'DEBIT_NOTE'; forInvoiceId?: string | null }
// `deliveryId`: the goods were on their way with it, and their serial numbers were said when they left.
export async function insertInvoice(tx: Tx, actorId: string | null, customer: { id: string; days: number }, x: Made, deliveryId?: string) {
  const { total, currency, issuedOn, paid } = x, id = crypto.randomUUID(), units = together(x.goods), locationId = units.length ? (await openLocation(tx, x.locationId)).id : null
  if (locationId) {
    const shelf = await shelves(tx, locationId, units)
    await takeSerials(tx, { ref: invoiceRef(id), kind: 'SOLD', to: 'SOLD', actorId, customerId: customer.id }, x.lines.flatMap(l => (l.productId && shelf.has(unitKey({ ...l, productId: l.productId })) ? [{ productId: l.productId, variantId: l.variantId, quantity: l.quantity, codes: l.serials, name: l.description, inventoryId: shelf.get(unitKey({ ...l, productId: l.productId }))! }] : [])), { every: !deliveryId, deliveryId })
    await moveStock(tx, { type: 'SALE_FULFILLMENT', reason: null, referenceId: invoiceRef(id), actorId, costed: true }, units.map(u => ({ inventoryId: shelf.get(unitKey(u))!, delta: -u.quantity })))
  }
  const number = x.kind ? await nextNumber(tx, 'debitNote', 'DB') : await nextNumber(tx, 'customerInvoice', 'INV')
  const invoice = await tx.customerInvoice.create({ data: { id, number, kind: x.kind ?? 'INVOICE', forInvoiceId: x.forInvoiceId ?? null, userId: customer.id, currency, total, vatAmount: x.vat, vatBps: x.vatBps, vatIncluded: x.vatIncluded, lbpRate: x.lbpRate, locationId, issuedOn, dueOn: x.dueOn ?? readDay(addDays(day(issuedOn), customer.days))!, reference: x.reference, notes: x.notes, createdById: actorId, clientRef: x.clientRef, lines: { create: x.lines } } })
  await tx.customerAccountEntry.create({ data: { type: 'CHARGE', userId: customer.id, invoiceId: id, amount: total, currency, onDay: issuedOn, actorId, clientRef: `inv:${id}` } })
  await creditSale(tx, x.seller, { invoiceId: id })
  if (paid) await writePayment(tx, actorId, { ...paid, userId: customer.id, invoiceId: id, onDay: issuedOn, currency, clientRef: `invpaid:${id}` })
  return invoice
}

// `total`: what the page showed. If the VAT rate changed meanwhile, the person looks again. `paid`: money taken at once.
// `anyway`: over the customer's credit limit, on purpose.
// `kind` DEBIT_NOTE: more to pay with no goods, and why (`notes`); `forInvoiceId`: the invoice it is about, if there is one.
export async function createInvoice(actorId: string, input: Record<string, unknown>) {
  const debit = input.kind === 'DEBIT_NOTE'
  if (debit) reasonOf(input.notes)
  const issuedOn = await pastDay(input.issuedOn), due = readDay(input.dueOn), clientRef = refOf(input.clientRef), raw = readLines(input.lines), rate = input.lbpRate == null ? null : input.lbpRate as number
  if (rate !== null && (!Number.isInteger(rate) || rate < MIN_RATE || rate > MAX_RATE)) throw userError('receive.err.rate')
  if (due && (due < issuedOn || day(due) > addDays(day(issuedOn), 3660))) throw userError('bills.err.due')
  const paid = input.paid ? readMoney(input.paid as Record<string, unknown>) : null
  return db.$transaction(async tx => {
    const customer = await holdCustomer(tx, input.customerId), same = await tx.customerInvoice.findUnique({ where: { clientRef } })
    if (same) return { invoice: same, again: true }
    if (!customer.active) throw userError('invoices.err.off', 409, undefined, { name: customer.name })
    await openMonth(tx, issuedOn)
    const { currency, vatBps, pricesWithVat: vatIncluded } = await tx.companyProfile.findUniqueOrThrow({ where: { id: 1 } })
    const { lines, goods } = await priceLines(tx, raw, vatBps, vatIncluded)
    if (debit && lines.some(l => l.productId)) throw userError('debits.err.goods')
    const forInvoice = debit && input.forInvoiceId ? await tx.customerInvoice.findUnique({ where: { id: String(input.forInvoiceId) }, select: { id: true, userId: true, voidedAt: true, credit: { select: { salespersonId: true } } } }) : null
    if (debit && input.forInvoiceId && (forInvoice?.userId !== customer.id || forInvoice.voidedAt)) throw userError('invoices.err.gone', 404)
    const { total, vat } = addLines(lines, vatIncluded)
    if (total < 1 || total > MAX_AMOUNT) throw userError('bills.err.total')
    if (total !== input.total) throw userError('invoices.err.changed', 409)
    if (paid && paid.amount > total) throw userError('invoices.err.paid')
    const { owed, ahead } = await owedBy(tx, customer.id)
    withinLimit(customer, owed - ahead + total - (paid?.amount ?? 0), input.anyway)
    const seller = await sellerOf(tx, input.salespersonId, forInvoice?.credit?.salespersonId ?? (await tx.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { salespersonId: true } })).salespersonId)
    const invoice = await insertInvoice(tx, actorId, customer, { seller, currency, vatBps, vatIncluded, total, vat, lines: lines.map(({ taxId: _t, ...l }, i) => ({ ...l, serials: raw[i].serials })), goods, locationId: input.locationId, issuedOn, dueOn: due, lbpRate: rate, reference: optional(input.reference, 60), notes: optional(input.notes, 500), clientRef, paid, ...(debit ? { kind: 'DEBIT_NOTE' as const, forInvoiceId: forInvoice?.id } : {}) })
    return { again: false, invoice }
  }, TIMES)
}
// An invoice made by mistake stops counting but stays in the list. Its goods go back where they left from, and what was paid
// for it pays the customer's other invoices.
export async function voidInvoice(actorId: string, id: string, raw: unknown) {
  const voidReason = reasonOf(raw)
  return db.$transaction(async tx => {
    const found = await tx.customerInvoice.findUnique({ where: { id }, select: { userId: true } })
    if (!found) throw userError('invoices.err.gone', 404)
    await holdCustomer(tx, found.userId)
    // It came from a delivery: the order waits for those goods again.
    const delivery = await tx.salesDelivery.findUnique({ where: { invoiceId: id }, include: { lines: true } })
    if (delivery) await tx.$queryRaw`SELECT 1 AS ok FROM "SalesOrder" WHERE "id" = ${delivery.orderId} FOR UPDATE`
    const invoice = await tx.customerInvoice.findUniqueOrThrow({ where: { id }, include: { lines: true, _count: { select: { creditNotes: true } } } }), voided = { voidedAt: new Date(), voidedById: actorId, voidReason }
    if (invoice.voidedAt) throw userError('bills.err.voided', 409)
    if (invoice._count.creditNotes) throw userError('invoices.err.credited', 409)
    await tx.customerInvoice.update({ where: { id }, data: voided })
    await tx.customerAccountEntry.updateMany({ where: { invoiceId: id, type: 'CHARGE', voidedAt: null }, data: voided })
    if (delivery) {
      await tx.salesDelivery.update({ where: { id: delivery.id }, data: { status: 'VOID', problem: voidReason } })
      await tx.salesOrder.updateMany({ where: { id: delivery.orderId, status: 'DONE' }, data: { status: 'OPEN', endedAt: null, endedById: null } })
      for (const l of delivery.lines) await tx.salesOrderLine.update({ where: { id: l.orderLineId }, data: { delivered: { decrement: l.quantity } } })
    }
    if (invoice.locationId) {
      // Exactly the shelves it took from, whatever the products became since.
      const took = await tx.inventoryMovement.groupBy({ by: ['inventoryId'], where: { referenceId: invoiceRef(id) }, _sum: { quantity: true } })
      await moveStock(tx, { type: 'RETURN', reason: voidReason, referenceId: invoiceRef(id), actorId, costed: true }, took.map(m => ({ inventoryId: m.inventoryId, delta: -m._sum.quantity! })))
      const from = await tx.inventoryItem.findMany({ where: { id: { in: took.map(m => m.inventoryId) } }, select: { id: true, productId: true, variantId: true } })
      await backSerials(tx, invoiceRef(id), { ref: invoiceRef(id), kind: 'BACK', actorId, note: voidReason }, from.map(f => ({ productId: f.productId, variantId: f.variantId, onto: f.id, quantity: -took.find(m => m.inventoryId === f.id)!._sum.quantity!, codes: [], name: '' })))
    }
    return invoice
  }, TIMES)
}

// ---- Credit notes ----
// Part or all of an invoice taken back: chosen quantities of its lines (`lines`), or just an amount off it (`amount`, with its
// VAT). `goods`: what came back goes in stock again, where it left from. Money given back at once is never more than the
// customer then has ahead; the rest comes off what they owe.
export async function creditable(invoiceId: string, tx: Tx | typeof db = db) {
  const invoice = await tx.customerInvoice.findUnique({ where: { id: invoiceId }, include: { lines: { orderBy: [{ position: 'asc' }, { id: 'asc' }] }, creditNotes: { include: { lines: true }, orderBy: { createdAt: 'asc' } } } })
  if (!invoice) return null
  const back = new Map<string, number>()
  for (const c of invoice.creditNotes) for (const l of c.lines) if (l.invoiceLineId) back.set(l.invoiceLineId, (back.get(l.invoiceLineId) ?? 0) + l.quantity)
  const sum = (key: 'total' | 'vatAmount') => invoice.creditNotes.reduce((n, c) => n + c[key], 0)
  return { invoice, lines: invoice.lines.map(l => ({ ...l, left: l.quantity - (back.get(l.id) ?? 0) })), left: { total: invoice.total - sum('total'), vat: invoice.vatAmount - sum('vatAmount') } }
}
export async function createCreditNote(actorId: string, invoiceId: string, input: Record<string, unknown>) {
  const reason = reasonOf(input.reason), clientRef = refOf(input.clientRef), payout = input.payout == null ? 0 : cents(input.payout, 0), method = payout ? GIVE_BACK_METHODS.find(m => m === input.method) : null, issuedOn = readDay(await companyToday())!
  if (method === undefined) throw userError('bills.err.method')
  const amount = input.amount == null ? null : cents(input.amount), wanted = new Map((Array.isArray(input.lines) ? input.lines.slice(0, MAX_LINES) as Record<string, unknown>[] : []).map(l => [String(l?.id ?? ''), readQuantity(l?.quantity, 0, 'KG')] as const).filter(([, n]) => n > 0))
  const codes = new Map((Array.isArray(input.lines) ? input.lines.slice(0, MAX_LINES) as Record<string, unknown>[] : []).map(l => [String(l?.id ?? ''), readSerials(l?.serials)] as const))
  if (amount === null && !wanted.size) throw userError('credits.err.nothing')
  return db.$transaction(async tx => {
    const found = await tx.customerInvoice.findUnique({ where: { id: invoiceId }, select: { userId: true } })
    if (!found) throw userError('invoices.err.gone', 404)
    const customer = await holdCustomer(tx, found.userId), same = await tx.creditNote.findUnique({ where: { clientRef } })
    if (same) return { note: same, again: true }
    await openMonth(tx, issuedOn)
    const { invoice, lines: all, left } = (await creditable(invoiceId, tx))!
    if (invoice.voidedAt) throw userError('bills.err.voided', 409)
    const lines = amount !== null ? [] : [...wanted].map(([id, quantity]) => {
      const l = all.find(x => x.id === id)
      if (!l) throw userError('error.invalid')
      if (quantity > l.left) throw userError('bills.err.left', 409, undefined, { name: l.description, left: inUnits(l.left, l.measure) })
      const part = (whole: number) => nextShare(whole, l.quantity - l.left, quantity, l.quantity)
      return { invoiceLineId: l.id, description: l.description, productId: l.productId, variantId: l.variantId, measure: l.measure, quantity, unitPrice: l.unitPrice, total: part(l.total), vatAmount: part(l.vatAmount), vatBps: l.vatBps, taxName: l.taxName }
    })
    const sums = addLines(lines, invoice.vatIncluded), total = amount ?? sums.total
    if (!total) throw userError('credits.err.free')
    if (total > left.total) throw userError('credits.err.more', 409, undefined, { left: formatMoney(left.total, 'en') })
    // The last of an invoice takes the last of its VAT, whatever way the parts were credited.
    const vatAmount = Math.min(total - 1, total === left.total ? left.vat : amount === null ? sums.vat : share(invoice.vatAmount, amount, invoice.total), left.vat)
    const { owed, ahead } = await owedBy(tx, customer.id)
    if (payout > Math.max(0, total + ahead - owed)) throw userError('credits.err.payout', 409)
    const id = crypto.randomUUID(), units = input.goods === true && invoice.locationId ? together(lines.flatMap(l => (l.productId ? [{ ...l, productId: l.productId }] : []))) : []
    let locationId: string | null = null
    if (units.length) {
      // Only what this invoice took out can come back, to the shelf it left.
      const took = await tx.$queryRaw<(Unit & { inventoryId: string })[]>`SELECT DISTINCT i."productId", i."variantId", i."id" AS "inventoryId" FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" WHERE m."referenceId" = ${invoiceRef(invoiceId)}`, at = new Map(took.map(m => [unitKey(m), m.inventoryId]))
      const back = units.flatMap(u => (at.has(unitKey(u)) ? [{ inventoryId: at.get(unitKey(u))!, delta: u.quantity }] : []))
      if (back.length) { locationId = invoice.locationId; await moveStock(tx, { type: 'RETURN', reason, referenceId: creditRef(id), actorId, costed: true }, back)
        await backSerials(tx, invoiceRef(invoiceId), { ref: creditRef(id), kind: 'BACK', actorId, note: reason }, lines.flatMap(l => { const onto = l.productId && at.get(unitKey({ productId: l.productId, variantId: l.variantId })); return onto ? [{ productId: l.productId!, variantId: l.variantId, quantity: l.quantity, codes: codes.get(l.invoiceLineId) ?? [], name: l.description, onto }] : [] })) }
    }
    const number = await nextNumber(tx, 'creditNote', 'CN'), own = { userId: customer.id, currency: invoice.currency, onDay: issuedOn, actorId }
    const note = await tx.creditNote.create({ data: { id, number, invoiceId, userId: customer.id, currency: invoice.currency, total, vatBps: invoice.vatBps, vatAmount, reason, issuedOn, locationId, payoutMethod: method, payoutAmount: payout, createdById: actorId, clientRef, lines: { create: amount === null ? lines : [{ description: reason, quantity: 1, unitPrice: amount, total: amount, vatAmount }] } } })
    await tx.customerAccountEntry.create({ data: { ...own, type: 'CREDIT_NOTE', invoiceId, amount: -total, reference: number, note: reason, clientRef: `cn:${id}` } })
    if (payout) await tx.customerAccountEntry.create({ data: { ...own, type: 'PAYOUT', number: await nextNumber(tx, 'customerPayout', 'GB'), amount: payout, method, reference: number, note: reason, clientRef: `cnpay:${id}` } })
    return { again: false, note }
  }, TIMES)
}

// ---- Money ----
// More than is owed is refused unless `ahead` says it is meant (a deposit).
// `till`: holds the shift whose drawer it goes into, before anything else.
export async function receivePayment(actorId: string, input: Record<string, unknown>, till?: (tx: Tx) => Promise<string>) {
  const money = readMoney(input), onDay = await pastDay(input.paidOn), clientRef = refOf(input.clientRef), invoiceId = optional(input.invoiceId, 64), { currency } = await getCompanyProfile()
  return db.$transaction(async tx => {
    const shiftId = till ? await till(tx) : null, customer = await holdCustomer(tx, input.customerId), same = await tx.customerAccountEntry.findUnique({ where: { clientRef } })
    if (same) return { payment: same, again: true }
    await openMonth(tx, onDay)
    if (invoiceId) {
      const invoice = await tx.customerInvoice.findUnique({ where: { id: invoiceId }, select: { userId: true, voidedAt: true } })
      if (invoice?.userId !== customer.id) throw userError('invoices.err.gone', 404)
      if (invoice.voidedAt) throw userError('bills.err.voided', 409)
    }
    if (money.amount > (await owedBy(tx, customer.id)).owed && input.ahead !== true) throw userError('receive.err.more', 409, 'MORE_THAN_OWED', { name: customer.name })
    return { again: false, payment: await writePayment(tx, actorId, { ...money, shiftId, userId: customer.id, invoiceId, onDay, currency, clientRef, reference: input.reference, note: input.notes }) }
  }, TIMES)
}
// Money the company gives up on. It leaves the account and is a loss in the books.
export async function writeOff(actorId: string, input: Record<string, unknown>) {
  const amount = cents(input.amount), note = reasonOf(input.reason), clientRef = refOf(input.clientRef), onDay = readDay(await companyToday())!, { currency } = await getCompanyProfile()
  return db.$transaction(async tx => {
    const customer = await holdCustomer(tx, input.customerId), same = await tx.customerAccountEntry.findUnique({ where: { clientRef } })
    if (same) return { entry: same, again: true }
    await openMonth(tx, onDay)
    if (amount > (await owedBy(tx, customer.id)).owed) throw userError('receive.err.writeOff', 409, undefined, { name: customer.name })
    return { again: false, entry: await tx.customerAccountEntry.create({ data: { type: 'WRITE_OFF', number: await nextNumber(tx, 'writeOff', 'WO'), userId: customer.id, amount: -amount, currency, onDay, note, actorId, clientRef } }) }
  }, TIMES)
}
// Only money in and write-offs: an invoice has its own void, and a credit note stays.
export async function voidEntry(actorId: string, id: string, raw: unknown) {
  const voidReason = reasonOf(raw)
  return db.$transaction(async tx => {
    const found = await tx.customerAccountEntry.findUnique({ where: { id }, select: { userId: true, type: true } })
    if (!found || !['PAYMENT', 'WRITE_OFF'].includes(found.type)) throw userError('bills.err.noPayment', 404)
    await holdCustomer(tx, found.userId)
    if (!(await tx.customerAccountEntry.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actorId, voidReason } })).count) throw userError('bills.err.voided', 409)
    return tx.customerAccountEntry.findUniqueOrThrow({ where: { id } })
  }, TIMES)
}
// How long they have to pay, and how much they may owe (0: no limit).
export async function saveTerms(actorId: string, customerId: string, input: Record<string, unknown>) {
  const days = input.days, limit = input.limit == null ? 0 : cents(input.limit, 0)
  if (!Number.isInteger(days) || (days as number) < 0 || (days as number) > 365) throw userError('terms.err.days')
  return db.$transaction(async tx => {
    const customer = await holdCustomer(tx, customerId), now = { termsDays: days as number, creditLimit: limit, updatedById: actorId }
    await tx.customerAccount.upsert({ where: { userId: customer.id }, create: { userId: customer.id, ...now }, update: now })
    return { name: customer.name, before: { days: customer.days, limit: customer.limit }, now: { days: days as number, limit } }
  }, TIMES)
}

// ---- Reading ----
export type InvoiceRow = { id: string; kind: string; number: string; customerId: string; customer: string; reference: string | null; issuedOn: Date; dueOn: Date; total: number; paid: number; status: BillStatus }
const STATUS = Prisma.sql`CASE WHEN i."voidedAt" IS NOT NULL THEN 'VOID' WHEN p.paid >= i."total" THEN 'PAID' WHEN p.paid > 0 THEN 'PART_PAID' ELSE 'OPEN' END`
export async function invoiceList(input: { kind?: 'DEBIT_NOTE'; q: string; customerId: string; view: BillView; today: string; page: number; size: number }) {
  const { q, today, customerId } = input, open = Prisma.sql`AND i."voidedAt" IS NULL AND p.paid < i."total"`
  const only = { open, overdue: Prisma.sql`${open} AND i."dueOn" < ${today}::date`, soon: Prisma.sql`${open} AND i."dueOn" >= ${today}::date AND i."dueOn" <= ${addDays(today, SOON_DAYS)}::date`, later: Prisma.sql`${open} AND i."dueOn" > ${addDays(today, SOON_DAYS)}::date`, paid: Prisma.sql`AND i."voidedAt" IS NULL AND p.paid >= i."total"`, void: Prisma.sql`AND i."voidedAt" IS NOT NULL`, all: Prisma.empty }[input.view]
  const from = Prisma.sql`FROM "CustomerInvoice" i JOIN "Customer" c ON c."id" = i."userId" LEFT JOIN ${PAID(customerId)} p ON p."invoiceId" = i."id"
    WHERE (${input.kind ?? ''} = '' OR i."kind" = ${input.kind ?? ''}) AND (${customerId} = '' OR i."userId" = ${customerId}) AND (${q} = '' OR strpos(lower(i."number"), lower(${q})) > 0 OR strpos(lower(COALESCE(i."reference", '')), lower(${q})) > 0 OR strpos(lower(c."name"), lower(${q})) > 0) ${only}`
  const [{ n, sum, left }] = await db.$queryRaw<{ n: number; sum: number; left: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(i."total"), 0)::float8 AS sum, COALESCE(sum(i."total" - p.paid), 0)::float8 AS left ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  const order = ['open', 'overdue', 'soon', 'later'].includes(input.view) ? Prisma.sql`i."dueOn", i."number"` : Prisma.sql`i."issuedOn" DESC, i."createdAt" DESC, i."id"`
  const rows = await db.$queryRaw<(Omit<InvoiceRow, 'paid'> & { paid: bigint | null })[]>`SELECT i."id", i."kind", i."number", i."userId" AS "customerId", c."name" AS customer, i."reference", i."issuedOn", i."dueOn", i."total", p.paid, ${STATUS} AS status ${from} ORDER BY ${order} LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows: rows.map(r => ({ ...r, paid: Number(r.paid ?? 0) })), total: n, sum, left, page, pages }
}
export async function invoicePage(id: string) {
  const found = await creditable(id)
  if (!found) return null
  const { userId, locationId } = found.invoice, [forInvoice, debits, out] = await Promise.all([found.invoice.forInvoiceId ? db.customerInvoice.findUnique({ where: { id: found.invoice.forInvoiceId }, select: { id: true, number: true } }) : null, db.customerInvoice.findMany({ where: { forInvoiceId: id }, orderBy: { createdAt: 'asc' }, select: { id: true, number: true, issuedOn: true, notes: true, total: true, voidedAt: true } }), outWith(invoiceRef(id))])
  const [[state], customer, location, payments, balance] = await Promise.all([
    db.$queryRaw<{ paid: bigint | null; status: BillStatus }[]>`SELECT p.paid, ${STATUS} AS status FROM "CustomerInvoice" i LEFT JOIN ${PAID(userId)} p ON p."invoiceId" = i."id" WHERE i."id" = ${id}`,
    db.customer.findUniqueOrThrow({ where: { id: userId }, include: { addresses: { where: { isDefault: true }, take: 1 } } }), locationId ? db.storeLocation.findUnique({ where: { id: locationId }, select: { name: true } }) : null,
    db.customerAccountEntry.findMany({ where: { invoiceId: id, type: 'PAYMENT' }, orderBy: [{ onDay: 'asc' }, { createdAt: 'asc' }] }), owedBy(db, userId),
  ])
  return { ...found, forInvoice, debits, out, customer, location: location?.name ?? null, payments, balance, paid: Number(state.paid ?? 0), status: state.status }
}
// What is paid of some of one customer's invoices.
export async function paidOf(customerId: string, ids: string[]) {
  const rows = ids.length ? await db.$queryRaw<{ id: string; paid: bigint }[]>`SELECT p."invoiceId" AS id, p.paid FROM ${PAID(customerId)} p WHERE p."invoiceId" IN (${Prisma.join(ids)})` : []
  return new Map(rows.map(r => [r.id, Number(r.paid)]))
}
// What is still to pay on one invoice. The customer is held already.
export async function openOf(tx: Tx, invoice: { id: string; userId: string; total: number }) {
  const [row] = await tx.$queryRaw<{ paid: bigint }[]>`SELECT p.paid FROM ${PAID(invoice.userId)} p WHERE p."invoiceId" = ${invoice.id}`
  return invoice.total - Number(row?.paid ?? 0)
}
// Every customer who owes, or paid ahead, and how late it is.
export type Owing = { id: string; name: string; phone: string | null; phoneKey: string | null; owed: number; notDue: number; d30: number; d60: number; d90: number; older: number; ahead: number; nextDue: Date | null }
export async function owingList(today: string): Promise<Owing[]> {
  const late = Prisma.sql`${today}::date - o.due`, part = (when: Prisma.Sql) => Prisma.sql`COALESCE(sum(o.left_) FILTER (WHERE ${when}), 0)::bigint`
  const rows = await db.$queryRaw<(Pick<Owing, 'id' | 'name' | 'phone' | 'phoneKey' | 'nextDue'> & Record<'owed' | 'notDue' | 'd30' | 'd60' | 'd90' | 'older' | 'ahead', bigint>)[]>`
    WITH o AS (SELECT p."userId", p."amount" - p.paid AS left_, COALESCE(i."dueOn"::date, p."onDay") AS due FROM ${PAID()} p LEFT JOIN "CustomerInvoice" i ON i."id" = p."invoiceId" WHERE p.paid < p."amount"),
      open AS (SELECT o."userId", sum(o.left_)::bigint AS owed, min(o.due) AS due, ${part(Prisma.sql`${late} <= 0`)} AS not_due, ${part(Prisma.sql`${late} BETWEEN 1 AND 30`)} AS d30, ${part(Prisma.sql`${late} BETWEEN 31 AND 60`)} AS d60, ${part(Prisma.sql`${late} BETWEEN 61 AND 90`)} AS d90, ${part(Prisma.sql`${late} > 90`)} AS older FROM o GROUP BY 1),
      ahead AS (SELECT "userId", -sum("amount")::bigint AS n FROM "CustomerAccountEntry" WHERE "voidedAt" IS NULL GROUP BY 1 HAVING sum("amount") < 0)
    SELECT c."id", c."name", c."phone", c."phoneKey", COALESCE(o.owed, 0) AS owed, COALESCE(o.not_due, 0) AS "notDue", COALESCE(o.d30, 0) AS d30, COALESCE(o.d60, 0) AS d60, COALESCE(o.d90, 0) AS d90, COALESCE(o.older, 0) AS older, COALESCE(a.n, 0) AS ahead, o.due::timestamp AS "nextDue"
    FROM "Customer" c LEFT JOIN open o ON o."userId" = c."id" LEFT JOIN ahead a ON a."userId" = c."id" WHERE o."userId" IS NOT NULL OR a.n IS NOT NULL ORDER BY o.owed DESC NULLS LAST, c."name"`
  return rows.map(r => ({ ...r, owed: Number(r.owed), notDue: Number(r.notDue), d30: Number(r.d30), d60: Number(r.d60), d90: Number(r.d90), older: Number(r.older), ahead: Number(r.ahead) }))
}
export async function customerStatement(customerId: string, from: Date, to: Date) {
  const [[before], entries] = await Promise.all([
    db.$queryRaw<{ n: bigint }[]>`SELECT COALESCE(sum("amount"), 0)::bigint AS n FROM "CustomerAccountEntry" WHERE "userId" = ${customerId} AND "voidedAt" IS NULL AND "onDay" < ${from}::date`,
    db.customerAccountEntry.findMany({ where: { userId: customerId, onDay: { gte: from, lte: to } }, include: { invoice: { select: { number: true, reference: true, kind: true } } } }),
  ])
  return runAccount(Number(before.n), entries.map(e => ({ id: e.id, type: e.type, debit: e.type === 'CHARGE' && e.invoice?.kind === 'DEBIT_NOTE', day: day(e.onDay), createdAt: e.createdAt, amount: e.amount, number: e.type === 'CHARGE' ? e.invoice?.number ?? e.reference : e.number ?? e.reference, method: e.method, reference: e.type === 'CHARGE' ? e.invoice?.reference ?? null : e.number ? e.reference : null, note: e.note, lbp: e.lbp, rate: e.rate, saleId: e.orderId, invoiceId: e.invoiceId, invoice: e.invoice?.number ?? null, voided: !!e.voidedAt, voidReason: e.voidReason })))
}
// The day's rate, set for the till; without one, the rate used last, so nobody types it twice a day.
export async function lastRate(): Promise<number | null> {
  const today = await db.posExchangeRate.findFirst({ where: { effectiveAt: { lte: new Date() } }, orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }], select: { lbpPerUsd: true } })
  if (today) return today.lbpPerUsd
  const [r] = await db.$queryRaw<{ rate: number }[]>`SELECT x.rate FROM ((SELECT "rate", "createdAt" FROM "CustomerAccountEntry" WHERE "rate" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1) UNION ALL (SELECT "lbpRate", "createdAt" FROM "CustomerInvoice" WHERE "lbpRate" IS NOT NULL ORDER BY "createdAt" DESC LIMIT 1)) x(rate, at) ORDER BY x.at DESC LIMIT 1`
  return r?.rate ?? null
}
