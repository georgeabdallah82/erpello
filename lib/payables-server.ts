import { Prisma } from '@prisma/client'
import { companyToday, day, readDay } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { addLanded, holdLanded, readLanded, removeLanded } from '@/lib/landed-server'
import { inUnits } from '@/lib/measures'
import { formatMoney } from '@/lib/money'
import { nextShare, share } from '@/lib/packs'
import { MAX_AMOUNT, MAX_BILL_LINES, PAYMENT_METHODS, REFUND_METHODS, SOON_DAYS, addDays, returnVat, statement, type BillStatus, type BillView, type StatementRow } from '@/lib/payables'
import { db } from '@/lib/prisma'
import { readSerials } from '@/lib/serials'
import { takeSerials } from '@/lib/serials-server'
import { TIMES, lockShelves, moveStock, nextNumber, readQuantity, shelves, unitKey, type Tx } from '@/lib/stock'
import { userError } from '@/lib/user-error'

// What the company owes its suppliers (docs/decisions/011-bills.md). Every write first holds the supplier, so two people
// paying one supplier at once are taken one after the other, each seeing what the other left. A save carries a
// `clientRef` made by the page: sent twice (a double tap, a lost connection), it makes one record.
// The database itself refuses deleting a bill or payment, or changing its money.
const text = (raw: unknown, max: number) => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const optional = (raw: unknown, max: number) => text(raw, max) || null
const refOf = (raw: unknown) => { const r = text(raw, 80); if (!/^[\w-]{8,80}$/.test(r)) throw userError('error.invalid'); return r }
function cents(raw: unknown, min = 1) {
  if (!Number.isInteger(raw) || (raw as number) < min || (raw as number) > MAX_AMOUNT) throw userError('bills.err.amount')
  return raw as number
}
async function pastDay(raw: unknown) {
  const today = await companyToday(), on = readDay(raw) ?? readDay(today)!
  if (day(on) > today) throw userError('bills.err.future')
  return on
}
async function openMonth(tx: Tx, on: Date) {
  const month = day(on).slice(0, 7)
  if (await tx.accountingPeriodClose.findUnique({ where: { month } })) throw userError('purchases.err.closed', 409, undefined, { month })
}
// Held until this save ends. Taken before any shelf, always in that order.
export async function holdSupplier(tx: Tx, id: unknown) {
  const [found] = await tx.$queryRaw<{ id: string; name: string; active: boolean; paymentDays: number }[]>`SELECT "id", "name", "active", "paymentDays" FROM "Supplier" WHERE "id" = ${String(id ?? '')} FOR NO KEY UPDATE`
  if (!found) throw userError('suppliers.err.choose')
  return found
}

// ---- What is paid ----
// A payment that names a bill pays that one first. What is left of it, and every payment that names none, pays the
// supplier's oldest open bills. Whatever remains after all bills is money paid ahead, which the next bills use up.
// A voided bill or payment counts for nothing. `supplierId`: only theirs, or '' for everyone's.
const PAID = (supplierId = '') => Prisma.sql`(WITH pays AS (SELECT p."supplierId", p."amount", b."id" AS bill FROM "SupplierPayment" p LEFT JOIN "SupplierBill" b ON b."id" = p."billId" AND b."voidedAt" IS NULL WHERE p."voidedAt" IS NULL AND (${supplierId} = '' OR p."supplierId" = ${supplierId})),
  named AS (SELECT bill, sum("amount") AS n FROM pays WHERE bill IS NOT NULL GROUP BY 1),
  live AS (SELECT b."id", b."supplierId", b."total", b."issuedOn", b."createdAt", LEAST(b."total", COALESCE(n.n, 0)) AS own FROM "SupplierBill" b LEFT JOIN named n ON n.bill = b."id" WHERE b."voidedAt" IS NULL AND (${supplierId} = '' OR b."supplierId" = ${supplierId})),
  pool AS (SELECT p."supplierId", p.n - COALESCE((SELECT sum(l.own) FROM live l WHERE l."supplierId" = p."supplierId"), 0) AS n FROM (SELECT "supplierId", sum("amount") AS n FROM pays GROUP BY 1) p),
  queue AS (SELECT l.*, COALESCE(sum(l."total" - l.own) OVER (PARTITION BY l."supplierId" ORDER BY l."issuedOn", l."createdAt", l."id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM live l)
  SELECT q."id", (q.own + GREATEST(0, LEAST(q."total" - q.own, COALESCE(p.n, 0) - q.before)))::bigint AS paid FROM queue q LEFT JOIN pool p ON p."supplierId" = q."supplierId")`
// What is owed to one supplier, or how much was paid ahead: never both.
export async function balanceOf(tx: Pick<Tx, '$queryRaw'>, supplierId: string) {
  const [{ n }] = await tx.$queryRaw<{ n: bigint }[]>`SELECT (COALESCE((SELECT sum("total") FROM "SupplierBill" WHERE "supplierId" = ${supplierId} AND "voidedAt" IS NULL), 0) - COALESCE((SELECT sum("amount") FROM "SupplierPayment" WHERE "supplierId" = ${supplierId} AND "voidedAt" IS NULL), 0))::bigint AS n`
  return { owed: Math.max(0, Number(n)), ahead: Math.max(0, -Number(n)) }
}

// ---- Bills ----
export async function createBill(actorId: string, input: Record<string, unknown>) {
  const issuedOn = await pastDay(input.issuedOn), due = readDay(input.dueOn), clientRef = refOf(input.clientRef), vatAmount = input.vatAmount == null ? 0 : cents(input.vatAmount, 0), landed = readLanded(input.landed)
  if (!Array.isArray(input.lines) || !input.lines.length) throw userError('bills.err.empty')
  if (input.lines.length > MAX_BILL_LINES) throw userError('bills.err.tooMany', 400, undefined, { max: MAX_BILL_LINES })
  const lines = (input.lines as Record<string, unknown>[]).map(l => {
    const description = text(l?.description, 200), quantity = readQuantity(l?.quantity), unitCost = cents(l?.unitCost, 0)
    if (!description) throw userError('bills.err.description')
    return { description, quantity, unitCost, total: quantity * unitCost }
  })
  const goods = lines.reduce((n, l) => n + l.total, 0), total = goods + vatAmount
  if (goods < 1 || total > MAX_AMOUNT) throw userError('bills.err.total')
  if (due && (due < issuedOn || day(due) > addDays(day(issuedOn), 3660))) throw userError('bills.err.due')
  const { currency } = await getCompanyProfile()
  return db.$transaction(async tx => {
    const supplier = await holdSupplier(tx, input.supplierId), same = await tx.supplierBill.findUnique({ where: { clientRef } })
    if (same) return { bill: same, again: true }
    if (!supplier.active) throw userError('suppliers.err.off', 409, undefined, { name: supplier.name })
    await openMonth(tx, issuedOn)
    const goodsIn = landed && await holdLanded(tx, landed.receipts)
    const bill = await tx.supplierBill.create({ data: { number: await nextNumber(tx, 'supplierBill', 'BILL'), supplierId: supplier.id, source: 'MANUAL', landedBy: landed?.by ?? null, reference: optional(input.reference, 60), currency, total, vatAmount, issuedOn, dueOn: due ?? readDay(addDays(day(issuedOn), supplier.paymentDays))!, notes: optional(input.notes, 500), createdById: actorId, clientRef, lines: { create: lines } } })
    if (landed) await addLanded(tx, bill, goods, landed, goodsIn!)
    return { again: false, bill }
  }, TIMES)
}
// Inside the delivery's own save: its bill, at the order's costs. Nothing when everything in it was free.
export async function billForDelivery(tx: Tx, supplier: { id: string; paymentDays: number }, r: { id: string; purchaseOrderId: string; reference: string | null; goodsTotal: number; vatAmount: number; receivedOn: Date; createdById: string | null }, currency: string) {
  if (!r.goodsTotal) return null
  const bill = await tx.supplierBill.create({ data: { number: await nextNumber(tx, 'supplierBill', 'BILL'), supplierId: supplier.id, source: 'PURCHASE_ORDER', purchaseOrderId: r.purchaseOrderId, receiptId: r.id, reference: r.reference, currency, total: r.goodsTotal + r.vatAmount, vatAmount: r.vatAmount, issuedOn: r.receivedOn, dueOn: readDay(addDays(day(r.receivedOn), supplier.paymentDays))!, createdById: r.createdById } })
  await tx.$executeRaw`INSERT INTO "SupplierBillLine" ("id", "billId", "description", "productId", "variantId", "quantity", "unitCost", "total", "packName", "packSize", "measure")
    SELECT gen_random_uuid()::text, ${bill.id}, p."name" || COALESCE(' (' || v."name" || ')', ''), l."productId", l."variantId", l."quantity", l."unitCost", l."total", l."packName", l."packSize", l."measure"
    FROM "PurchaseReceiptLine" l JOIN "Product" p ON p."id" = l."productId" LEFT JOIN "ProductVariant" v ON v."id" = l."variantId" WHERE l."receiptId" = ${r.id}`
  return bill
}

const reasonOf = (raw: unknown) => { const reason = text(raw, 200); if (reason.length < 3) throw userError('bills.err.reason'); return reason }
// A bill entered by mistake stops counting but stays in the list and on the statement. What was paid for it then pays
// the supplier's other bills.
export async function voidBill(actorId: string, id: string, raw: unknown) {
  const voidReason = reasonOf(raw)
  return db.$transaction(async tx => {
    const found = await tx.supplierBill.findUnique({ where: { id }, select: { supplierId: true, receiptId: true } })
    if (!found) throw userError('bills.err.gone', 404)
    if (found.receiptId) throw userError('bills.err.delivery', 409)
    await holdSupplier(tx, found.supplierId)
    if (await tx.supplierReturn.count({ where: { billId: id } })) throw userError('bills.err.returned', 409)
    if (!(await tx.supplierBill.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actorId, voidReason } })).count) throw userError('bills.err.voided', 409)
    const bill = await tx.supplierBill.findUniqueOrThrow({ where: { id } })
    if (bill.landedBy) await removeLanded(tx, bill)
    return bill
  }, TIMES)
}

// ---- Payments ----
// More than is owed is refused unless `ahead` says it is meant (a deposit).
export async function recordPayment(actorId: string, input: Record<string, unknown>) {
  const amount = cents(input.amount), method = PAYMENT_METHODS.find(m => m === input.method), paidOn = await pastDay(input.paidOn), clientRef = refOf(input.clientRef), billId = optional(input.billId, 64)
  if (!method) throw userError('bills.err.method')
  const { currency } = await getCompanyProfile()
  return db.$transaction(async tx => {
    const supplier = await holdSupplier(tx, input.supplierId), same = await tx.supplierPayment.findUnique({ where: { clientRef } })
    if (same) return { payment: same, again: true }
    await openMonth(tx, paidOn)
    if (billId) {
      const bill = await tx.supplierBill.findUnique({ where: { id: billId }, select: { supplierId: true, voidedAt: true } })
      if (bill?.supplierId !== supplier.id) throw userError('bills.err.gone', 404)
      if (bill.voidedAt) throw userError('bills.err.voided', 409)
    }
    const { owed } = await balanceOf(tx, supplier.id)
    if (amount > owed && input.ahead !== true) throw userError('bills.err.more', 409, 'MORE_THAN_OWED', { name: supplier.name })
    return { again: false, payment: await tx.supplierPayment.create({ data: { number: await nextNumber(tx, 'supplierPayment', 'PAY'), supplierId: supplier.id, billId, amount, currency, method, paidOn, reference: optional(input.reference, 60), notes: optional(input.notes, 500), createdById: actorId, clientRef } }) }
  }, TIMES)
}
export async function voidPayment(actorId: string, id: string, raw: unknown) {
  const voidReason = reasonOf(raw)
  return db.$transaction(async tx => {
    const found = await tx.supplierPayment.findUnique({ where: { id }, select: { supplierId: true, method: true } })
    if (!found) throw userError('bills.err.noPayment', 404)
    if (found.method === 'RETURN') throw userError('bills.err.credit', 409)
    await holdSupplier(tx, found.supplierId)
    if (!(await tx.supplierPayment.updateMany({ where: { id, voidedAt: null }, data: { voidedAt: new Date(), voidedById: actorId, voidReason } })).count) throw userError('bills.err.voided', 409)
    return tx.supplierPayment.findUniqueOrThrow({ where: { id } })
  }, TIMES)
}

// ---- Returns ----
// Goods sent back from one of a supplier's bills, at what the bill says they cost, with their share of its VAT.
// - A delivery's bill put the goods on a shelf, so they leave the shelf they arrived at, out of the lot they came in.
//   A bill entered by hand did not, so no stock moves.
// - Money the supplier pays back now goes to the till or bank. The rest is credit for that bill (a payment with method
//   RETURN), and beyond it for their other bills.
export async function returnable(billId: string, tx: Tx | typeof db = db) {
  const bill = await tx.supplierBill.findUnique({ where: { id: billId }, include: { lines: { orderBy: [{ description: 'asc' }, { id: 'asc' }] }, returns: { include: { lines: true }, orderBy: { createdAt: 'asc' } } } })
  if (!bill) return null
  const back = new Map<string, number>()
  for (const r of bill.returns) for (const l of r.lines) back.set(l.billLineId, (back.get(l.billLineId) ?? 0) + l.quantity)
  return { bill, lines: bill.lines.map(l => ({ ...l, left: l.quantity - (back.get(l.id) ?? 0) })), vatReturned: bill.returns.reduce((n, r) => n + r.vatAmount, 0) }
}
export async function returnGoods(actorId: string, billId: string, input: Record<string, unknown>) {
  const reason = text(input.reason, 300), clientRef = refOf(input.clientRef), refundAmount = input.refundAmount == null ? 0 : cents(input.refundAmount, 0), refundMethod = refundAmount ? REFUND_METHODS.find(m => m === input.refundMethod) : null, issuedOn = readDay(await companyToday())!
  if (reason.length < 3) throw userError('bills.err.why')
  if (refundMethod === undefined) throw userError('bills.err.method')
  if (!Array.isArray(input.lines) || input.lines.length > 500) throw userError('error.invalid')
  const codes = new Map((input.lines as Record<string, unknown>[]).map(l => [String(l?.id ?? ''), readSerials(l?.serials)] as const))
  const wanted = new Map((input.lines as Record<string, unknown>[]).map(l => [String(l?.id ?? ''), readQuantity(l?.quantity, 0, 'KG')] as const).filter(([, n]) => n > 0))
  if (!wanted.size) throw userError('bills.err.nothing')
  return db.$transaction(async tx => {
    const found = await tx.supplierBill.findUnique({ where: { id: billId }, select: { supplierId: true } })
    if (!found) throw userError('bills.err.gone', 404)
    const supplier = await holdSupplier(tx, found.supplierId), same = await tx.supplierReturn.findUnique({ where: { clientRef } })
    if (same) return { goods: same, again: true }
    await openMonth(tx, issuedOn)
    const { bill, lines: all, vatReturned } = (await returnable(billId, tx))!
    if (bill.voidedAt) throw userError('bills.err.voided', 409)
    if (bill.landedBy) throw userError('landed.err.return', 409)
    const lines = [...wanted].map(([id, quantity]) => {
      const l = all.find(x => x.id === id)
      if (!l) throw userError('error.invalid')
      if (quantity > l.left) throw userError('bills.err.left', 409, undefined, { name: l.description, left: inUnits(l.left, l.measure) })
      return { billLineId: l.id, description: l.description, productId: l.productId, variantId: l.variantId, unitCost: l.unitCost, quantity, total: nextShare(l.total, l.quantity - l.left, quantity, l.quantity) }
    })
    const value = lines.reduce((n, l) => n + l.total, 0)
    if (!value) throw userError('bills.err.free')
    const vatAmount = returnVat({ billTotal: bill.total, billVat: bill.vatAmount, vatReturned, goods: value }), total = value + vatAmount, id = crypto.randomUUID()
    // An amount taken off before leaves less for the goods.
    const rest = leftOf(bill)
    if (total > rest) throw userError('debits.err.more', 409, undefined, { left: formatMoney(rest, 'en') })
    if (refundAmount > total) throw userError('bills.err.refund')
    const locationId = bill.receiptId ? (await tx.purchaseOrder.findUniqueOrThrow({ where: { id: bill.purchaseOrderId! }, select: { locationId: true } })).locationId! : null
    if (locationId) {
      const units = lines.map(l => ({ productId: l.productId!, variantId: l.variantId, quantity: l.quantity })), shelf = await shelves(tx, locationId, units), at = (u: typeof units[number]) => shelf.get(unitKey(u))!
      await lockShelves(tx, units.map(at))
      await takeSerials(tx, { ref: returnRef(id), kind: 'SUPPLIER', to: 'OFF', actorId, note: reason }, lines.map(l => ({ productId: l.productId!, variantId: l.variantId, quantity: l.quantity, codes: codes.get(l.billLineId) ?? [], name: l.description, inventoryId: at({ productId: l.productId!, variantId: l.variantId, quantity: 0 }) })), { every: true })
      // Their own lot first. What the lot no longer holds comes from the rest, as for anything that leaves a shelf.
      await tx.$executeRaw`UPDATE "StockBatch" b SET "remaining" = b."remaining" - w.take FROM (
        SELECT b."id", LEAST(b."remaining", u.quantity - COALESCE(sum(b."remaining") OVER (PARTITION BY b."inventoryId" ORDER BY b."receivedOn" DESC, b."id" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)) AS take
        FROM jsonb_to_recordset(${JSON.stringify(units.map(u => ({ ...u, inventoryId: at(u) })))}::jsonb) AS u("inventoryId" text, "productId" text, "variantId" text, quantity int)
        JOIN "PurchaseReceiptLine" l ON l."receiptId" = ${bill.receiptId} AND l."productId" = u."productId" AND l."variantId" IS NOT DISTINCT FROM u."variantId" AND l."lot" IS NOT NULL
        JOIN "StockBatch" b ON b."inventoryId" = u."inventoryId" AND b."lot" = l."lot" AND b."expiresOn" IS NOT DISTINCT FROM l."expiresOn" AND b."remaining" > 0) w WHERE b."id" = w."id" AND w.take > 0`
      await moveStock(tx, { type: 'RETURN', reason, referenceId: returnRef(id), actorId, costed: true }, units.map(u => ({ inventoryId: at(u), delta: -u.quantity })))
    }
    const number = await nextNumber(tx, 'supplierReturn', 'RET'), credit = total - refundAmount
    const payment = credit ? await tx.supplierPayment.create({ data: { number: await nextNumber(tx, 'supplierPayment', 'PAY'), supplierId: supplier.id, billId, amount: credit, currency: bill.currency, method: 'RETURN', paidOn: issuedOn, reference: number, notes: reason, createdById: actorId } }) : null
    return { again: false, goods: await tx.supplierReturn.create({ data: { id, number, billId, supplierId: supplier.id, currency: bill.currency, total, vatAmount, reason, issuedOn, locationId, refundMethod: refundMethod ?? null, refundAmount, paymentId: payment?.id ?? null, createdById: actorId, clientRef, lines: { create: lines } } }) }
  }, TIMES)
}
const leftOf = (bill: { total: number; returns: { total: number }[] }) => bill.total - bill.returns.reduce((n, r) => n + r.total, 0)
// A debit note: an amount off a bill, with no goods sent back (a wrong price, something missing). `amount` has its part of the bill's VAT inside.
export async function debitBill(actorId: string, billId: string, input: Record<string, unknown>) {
  const reason = text(input.reason, 300), clientRef = refOf(input.clientRef), total = cents(input.amount), issuedOn = readDay(await companyToday())!
  if (reason.length < 3) throw userError('bills.err.why')
  return db.$transaction(async tx => {
    const found = await tx.supplierBill.findUnique({ where: { id: billId }, select: { supplierId: true } })
    if (!found) throw userError('bills.err.gone', 404)
    const supplier = await holdSupplier(tx, found.supplierId), same = await tx.supplierReturn.findUnique({ where: { clientRef } })
    if (same) return { note: same, again: true }
    await openMonth(tx, issuedOn)
    const { bill, vatReturned } = (await returnable(billId, tx))!, rest = leftOf(bill)
    if (bill.voidedAt) throw userError('bills.err.voided', 409)
    if (bill.landedBy) throw userError('landed.err.return', 409)
    if (total > rest) throw userError('debits.err.more', 409, undefined, { left: formatMoney(rest, 'en') })
    // The last of a bill takes the last of its VAT.
    const vatLeft = bill.vatAmount - vatReturned, vatAmount = Math.min(vatLeft, total === rest ? vatLeft : share(bill.vatAmount, total, bill.total))
    const number = await nextNumber(tx, 'supplierDebit', 'SDN'), payment = await tx.supplierPayment.create({ data: { number: await nextNumber(tx, 'supplierPayment', 'PAY'), supplierId: supplier.id, billId, amount: total, currency: bill.currency, method: 'RETURN', paidOn: issuedOn, reference: number, notes: reason, createdById: actorId } })
    return { again: false, note: await tx.supplierReturn.create({ data: { number, kind: 'AMOUNT', billId, supplierId: supplier.id, currency: bill.currency, total, vatAmount, reason, issuedOn, paymentId: payment.id, createdById: actorId, clientRef } }) }
  }, TIMES)
}
export const returnRef = (id: string) => `supplierreturn:${id}`

// ---- Reading ----
export type BillRow = { id: string; number: string; supplierId: string; supplier: string; reference: string | null; issuedOn: Date; dueOn: Date; total: number; paid: number; status: BillStatus }
const STATUS = Prisma.sql`CASE WHEN b."voidedAt" IS NOT NULL THEN 'VOID' WHEN p.paid >= b."total" THEN 'PAID' WHEN p.paid > 0 THEN 'PART_PAID' ELSE 'OPEN' END`
const row = (r: Omit<BillRow, 'paid'> & { paid: bigint | null }): BillRow => ({ ...r, paid: Number(r.paid ?? 0) })
export async function billList(input: { q: string; supplierId: string; view: BillView; today: string; page: number; size: number }) {
  const { q, today, supplierId } = input, open = Prisma.sql`AND b."voidedAt" IS NULL AND p.paid < b."total"`
  const only = { open, overdue: Prisma.sql`${open} AND b."dueOn" < ${today}::date`, soon: Prisma.sql`${open} AND b."dueOn" >= ${today}::date AND b."dueOn" <= ${addDays(today, SOON_DAYS)}::date`, later: Prisma.sql`${open} AND b."dueOn" > ${addDays(today, SOON_DAYS)}::date`, paid: Prisma.sql`AND b."voidedAt" IS NULL AND p.paid >= b."total"`, void: Prisma.sql`AND b."voidedAt" IS NOT NULL`, all: Prisma.empty }[input.view]
  const from = Prisma.sql`FROM "SupplierBill" b JOIN "Supplier" s ON s."id" = b."supplierId" LEFT JOIN ${PAID(supplierId)} p ON p."id" = b."id"
    WHERE (${supplierId} = '' OR b."supplierId" = ${supplierId}) AND (${q} = '' OR strpos(lower(b."number"), lower(${q})) > 0 OR strpos(lower(COALESCE(b."reference", '')), lower(${q})) > 0 OR strpos(lower(s."name"), lower(${q})) > 0) ${only}`
  const [{ n, sum, left }] = await db.$queryRaw<{ n: number; sum: number; left: number }[]>`SELECT count(*)::int AS n, COALESCE(sum(b."total"), 0)::float8 AS sum, COALESCE(sum(b."total" - p.paid), 0)::float8 AS left ${from}`, pages = Math.max(1, Math.ceil(n / input.size)), page = Math.min(pages, Math.max(1, input.page))
  // What is owed: the most urgent first. Anything else: the newest first.
  const order = ['open', 'overdue', 'soon', 'later'].includes(input.view) ? Prisma.sql`b."dueOn", b."number"` : Prisma.sql`b."issuedOn" DESC, b."createdAt" DESC, b."id"`
  const rows = await db.$queryRaw<(Omit<BillRow, 'paid'> & { paid: bigint | null })[]>`SELECT b."id", b."number", b."supplierId", s."name" AS supplier, b."reference", b."issuedOn", b."dueOn", b."total", p.paid, ${STATUS} AS status ${from} ORDER BY ${order} LIMIT ${input.size} OFFSET ${(page - 1) * input.size}`
  return { rows: rows.map(row), total: n, sum, left, page, pages }
}
export async function billPage(id: string) {
  const found = await returnable(id)
  if (!found) return null
  const { supplierId } = found.bill
  const [[state], supplier, order, receipt, payments, balance] = await Promise.all([
    db.$queryRaw<{ paid: bigint | null; status: BillStatus }[]>`SELECT p.paid, ${STATUS} AS status FROM "SupplierBill" b LEFT JOIN ${PAID(supplierId)} p ON p."id" = b."id" WHERE b."id" = ${id}`,
    db.supplier.findUniqueOrThrow({ where: { id: supplierId } }), found.bill.purchaseOrderId ? db.purchaseOrder.findUnique({ where: { id: found.bill.purchaseOrderId }, select: { id: true, number: true, location: { select: { id: true, name: true } } } }) : null,
    found.bill.receiptId ? db.purchaseReceipt.findUnique({ where: { id: found.bill.receiptId }, select: { number: true } }) : null, db.supplierPayment.findMany({ where: { billId: id }, orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }] }), balanceOf(db, supplierId),
  ])
  return { ...found, supplier, order, receipt, payments, balance, paid: Number(state.paid ?? 0), status: state.status }
}

// Every supplier the company owes, or has paid ahead, and how late what it owes is.
export type Owed = { id: string; name: string; bills: number; owed: number; notDue: number; d30: number; d60: number; d90: number; older: number; ahead: number; nextDue: Date | null }
export async function owedList(today: string): Promise<Owed[]> {
  const late = Prisma.sql`${today}::date - b."dueOn"`, part = (when: Prisma.Sql) => Prisma.sql`COALESCE(sum(b.left_) FILTER (WHERE ${when}), 0)::bigint`
  const rows = await db.$queryRaw<(Pick<Owed, 'id' | 'name' | 'bills' | 'nextDue'> & Record<'owed' | 'notDue' | 'd30' | 'd60' | 'd90' | 'older' | 'ahead', bigint>)[]>`
    WITH b AS (SELECT b."supplierId", b."dueOn", b."total" - p.paid AS left_ FROM "SupplierBill" b JOIN ${PAID()} p ON p."id" = b."id" WHERE p.paid < b."total"),
      open AS (SELECT b."supplierId", count(*)::int AS bills, sum(b.left_)::bigint AS owed, min(b."dueOn") AS due, ${part(Prisma.sql`${late} <= 0`)} AS not_due, ${part(Prisma.sql`${late} BETWEEN 1 AND 30`)} AS d30, ${part(Prisma.sql`${late} BETWEEN 31 AND 60`)} AS d60, ${part(Prisma.sql`${late} BETWEEN 61 AND 90`)} AS d90, ${part(Prisma.sql`${late} > 90`)} AS older FROM b GROUP BY 1),
      ahead AS (SELECT x."supplierId", sum(x.n)::bigint AS n FROM (SELECT "supplierId", "amount"::bigint AS n FROM "SupplierPayment" WHERE "voidedAt" IS NULL UNION ALL SELECT "supplierId", -"total"::bigint FROM "SupplierBill" WHERE "voidedAt" IS NULL) x GROUP BY 1 HAVING sum(x.n) > 0)
    SELECT s."id", s."name", COALESCE(o.bills, 0) AS bills, COALESCE(o.owed, 0) AS owed, COALESCE(o.not_due, 0) AS "notDue", COALESCE(o.d30, 0) AS d30, COALESCE(o.d60, 0) AS d60, COALESCE(o.d90, 0) AS d90, COALESCE(o.older, 0) AS older, COALESCE(a.n, 0) AS ahead, o.due AS "nextDue"
    FROM "Supplier" s LEFT JOIN open o ON o."supplierId" = s."id" LEFT JOIN ahead a ON a."supplierId" = s."id" WHERE o.bills IS NOT NULL OR a.n IS NOT NULL ORDER BY o.owed DESC NULLS LAST, s."name"`
  return rows.map(r => ({ ...r, owed: Number(r.owed), notDue: Number(r.notDue), d30: Number(r.d30), d60: Number(r.d60), d90: Number(r.d90), older: Number(r.older), ahead: Number(r.ahead) }))
}

export async function supplierStatement(supplierId: string, from: Date, to: Date) {
  const [[before], bills, payments] = await Promise.all([
    db.$queryRaw<{ n: bigint }[]>`SELECT (COALESCE((SELECT sum("total") FROM "SupplierBill" WHERE "supplierId" = ${supplierId} AND "voidedAt" IS NULL AND "issuedOn" < ${from}::date), 0) - COALESCE((SELECT sum("amount") FROM "SupplierPayment" WHERE "supplierId" = ${supplierId} AND "voidedAt" IS NULL AND "paidOn" < ${from}::date), 0))::bigint AS n`,
    db.supplierBill.findMany({ where: { supplierId, issuedOn: { gte: from, lte: to } } }), db.supplierPayment.findMany({ where: { supplierId, paidOn: { gte: from, lte: to } } }),
  ])
  const rows: StatementRow[] = [
    ...bills.map(b => ({ kind: 'BILL' as const, id: b.id, number: b.number, day: day(b.issuedOn), createdAt: b.createdAt, amount: b.total, method: null, reference: b.reference, billId: b.id, voidReason: b.voidReason, voided: !!b.voidedAt })),
    ...payments.map(p => ({ kind: 'PAYMENT' as const, id: p.id, number: p.number, day: day(p.paidOn), createdAt: p.createdAt, amount: p.amount, method: p.method, reference: p.reference, billId: p.billId, voidReason: p.voidReason, voided: !!p.voidedAt })),
  ]
  return statement(Number(before.n), rows)
}
// What went back or came off a supplier's bill, newest first.
export async function supplierDebits(q: string, wanted: number, size = 50) {
  const has = { contains: q, mode: 'insensitive' as const }, where = q ? { OR: [{ number: has }, { reason: has }, { supplier: { name: has } }, { bill: { number: has } }] } : {}, total = await db.supplierReturn.count({ where }), pages = Math.max(1, Math.ceil(total / size)), page = Math.min(pages, Math.max(1, wanted))
  return { page, pages, rows: await db.supplierReturn.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * size, take: size, include: { supplier: { select: { name: true } }, bill: { select: { number: true } } } }) }
}
