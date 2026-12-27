import { Prisma } from '@prisma/client'
import { billPosting, costPosting, creditNotePosting, customerEntryPosting, delta, deliveryPosting, entryDate, invoicePosting, giftCardPosting, isBalanced, pointsPosting, salePosting, saleReturnPosting, stockPosting, supplierPaymentPosting, supplierReturnPosting, tillCashPosting, tillClosePosting, type EntrySource, type Posting } from '@/lib/accounting'
import { companyToday, day } from '@/lib/batches'
import { getCompanyProfile } from '@/lib/company/profile'
import { db } from '@/lib/prisma'
import { TIMES, type Tx } from '@/lib/stock'

// The posting run: brings the books up to date from the company's records (docs/decisions/010-books.md).
// - It works in batches. Each is one transaction that takes the ledger lock before it reads anything, so two runs at
//   once (the night's job and someone pressing "Bring up to date") never post the same thing twice.
// - Each kind of record has a finder below, which names the documents whose posting is missing or no longer right. A new
//   module adds its finder here, together with its posting in lib/accounting.ts.
const LAST_RUN = 'books.lastRun', BATCH = 200
export const LARGEST = 2_147_483_647 // cents: the largest amount one line of an entry holds
type Context = { timeZone: string }
type Finder = (tx: Tx, after: string, context: Context) => Promise<Posting[]>

// The day it was, where the company is.
export const dayIn = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

// Stock counted, found, lost or written off. A stock take, an opening count and what a transfer lost are one document
// each; any other change is its own. History rows never change (inventory_movement_final), so what a document posted
// only differs from what it should have when it is new. A change made while the item had no cost has nothing to post: filling
// in the cost does (findCostChanges).
export const STOCK_DOCUMENTS = Prisma.sql`(
  SELECT CASE WHEN m."referenceId" ~ '^(stocktake|opening|transfer):' THEN m."referenceId" ELSE 'invmove:' || m."id" END AS key, sum(COALESCE(m."value", m."quantity"::bigint * m."unitCost")) AS value, max(m."createdAt") AS at, min(m."id") AS move
  FROM "InventoryMovement" m WHERE m."type" IN ('ADJUSTMENT', 'DAMAGE') AND m."unitCost" IS NOT NULL GROUP BY 1)`
const findStock: Finder = async (tx, after, { timeZone }) => {
  const rows = await tx.$queryRaw<{ key: string; value: bigint; at: Date; type: string; reason: string | null; ref: string | null; product: string; take: string | null; transfer: string | null }[]>`
    WITH docs AS ${STOCK_DOCUMENTS}, posted AS (SELECT e."documentKey" AS key, sum(l."debit"::bigint - l."credit") AS value FROM "JournalEntry" e JOIN "JournalLine" l ON l."entryId" = e."id" JOIN "LedgerAccount" a ON a."id" = l."accountId" WHERE a."systemKey" = 'stock' GROUP BY 1),
      due AS (SELECT d.* FROM docs d LEFT JOIN posted p ON p.key = d.key WHERE d.value <> COALESCE(p.value, 0) AND abs(d.value) <= ${LARGEST} AND d.key > ${after} ORDER BY d.key LIMIT ${BATCH})
    SELECT d.key, d.value::bigint AS value, d.at, m."type"::text AS type, m."reason", m."referenceId" AS ref, p."name" || COALESCE(' (' || v."name" || ')', '') AS product, s."number" AS take, t."reference" AS transfer
    FROM due d JOIN "InventoryMovement" m ON m."id" = d.move JOIN "InventoryItem" i ON i."id" = m."inventoryId" JOIN "Product" p ON p."id" = i."productId" LEFT JOIN "ProductVariant" v ON v."id" = i."variantId"
    LEFT JOIN "StockTake" s ON m."referenceId" IN ('stocktake:' || s."id", 'opening:' || s."id") LEFT JOIN "InventoryTransfer" t ON m."referenceId" = 'transfer:' || t."id" ORDER BY d.key`
  return rows.map(r => {
    const source: EntrySource = r.ref?.startsWith('opening:') ? 'opening_stock' : r.ref?.startsWith('stocktake:') ? 'stock_take' : r.ref?.startsWith('transfer:') ? 'transfer_missing' : 'stock_change'
    const whole = !r.key.startsWith('invmove:')
    return stockPosting({ documentKey: r.key, source, date: dayIn(r.at, timeZone), value: Number(r.value), memo: [r.take ?? r.transfer, whole ? null : r.product, r.reason].filter(Boolean).join(' \u00b7 ') })
  })
}
// Deliveries. A receipt never changes, so it is posted once.
const findDeliveries: Finder = async (tx, after) => (await tx.$queryRaw<{ id: string; number: string; date: Date; supplier: string | null; goods: number; vat: number }[]>`
  SELECT r."id", r."number", r."receivedOn" AS date, s."name" AS supplier, r."goodsTotal" AS goods, r."vatAmount" AS vat FROM "PurchaseReceipt" r JOIN "PurchaseOrder" o ON o."id" = r."purchaseOrderId" LEFT JOIN "Supplier" s ON s."id" = o."supplierId"
  WHERE r."goodsTotal"::bigint + r."vatAmount" BETWEEN 1 AND ${LARGEST} AND 'purchase:' || r."id" > ${after} AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'purchase:' || r."id")
  ORDER BY 'purchase:' || r."id" LIMIT ${BATCH}`).map(r => deliveryPosting({ ...r, date: day(r.date) }))
// Bills entered by hand, and payments. One is due when it has no entry yet; once voided, when it has only the first one.
// Voided before it was ever posted, it needs none.
const due = (key: Prisma.Sql) => Prisma.sql`(SELECT count(*) FROM "JournalEntry" e WHERE e."documentKey" = ${key}) = CASE WHEN x."voidedAt" IS NULL THEN 0 ELSE 1 END`
type Voidable = { id: string; number: string; supplier: string; date: Date; voidedAt: Date | null }
const dated = (r: Voidable, timeZone: string) => ({ date: r.voidedAt ? dayIn(r.voidedAt, timeZone) : day(r.date), voided: !!r.voidedAt })
const findBills: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<(Voidable & { total: number; vat: number; landed: boolean })[]>`
  SELECT x."id", x."number", s."name" AS supplier, x."issuedOn" AS date, x."voidedAt", x."total", x."vatAmount" AS vat, x."landedBy" IS NOT NULL AS landed FROM "SupplierBill" x JOIN "Supplier" s ON s."id" = x."supplierId"
  WHERE x."receiptId" IS NULL AND 'bill:' || x."id" > ${after} AND ${due(Prisma.sql`'bill:' || x."id"`)} ORDER BY 'bill:' || x."id" LIMIT ${BATCH}`).map(r => billPosting({ ...r, ...dated(r, timeZone) }))
const findSupplierPayments: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<(Voidable & { amount: number; method: string })[]>`
  SELECT x."id", x."number", s."name" AS supplier, x."paidOn" AS date, x."voidedAt", x."amount", x."method" FROM "SupplierPayment" x JOIN "Supplier" s ON s."id" = x."supplierId"
  WHERE x."method" <> 'RETURN' AND 'spay:' || x."id" > ${after} AND ${due(Prisma.sql`'spay:' || x."id"`)} ORDER BY 'spay:' || x."id" LIMIT ${BATCH}`).map(r => supplierPaymentPosting({ ...r, ...dated(r, timeZone) }))
// Returns to suppliers, which never change.
const findSupplierReturns: Finder = async (tx, after) => (await tx.$queryRaw<{ id: string; number: string; supplier: string; date: Date; total: number; vat: number; refund: number; refundMethod: string | null; stock: number | null }[]>`
  SELECT r."id", r."number", s."name" AS supplier, r."issuedOn" AS date, r."total", r."vatAmount" AS vat, r."refundAmount" AS refund, r."refundMethod", CASE WHEN r."locationId" IS NOT NULL THEN (SELECT COALESCE(-sum(COALESCE(m."value", m."quantity"::bigint * m."unitCost")), 0)::float8 FROM "InventoryMovement" m WHERE m."referenceId" = 'supplierreturn:' || r."id") END AS stock FROM "SupplierReturn" r JOIN "Supplier" s ON s."id" = r."supplierId"
  WHERE 'sret:' || r."id" > ${after} AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'sret:' || r."id") ORDER BY 'sret:' || r."id" LIMIT ${BATCH}`).map(r => supplierReturnPosting({ ...r, date: day(r.date) }))
// Costs that changed while there was stock. The database worked out what each did to its value. What a freight or customs
// bill did is dated like that bill, so both fall in one month.
const findCostChanges: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; at: Date; value: number; opening: number; product: string | null; reference: string | null; landed: boolean; day: Date | null }[]>`
  SELECT c."id", COALESCE(CASE WHEN c."source" = 'landed_void' THEN b."voidedAt" END, c."createdAt") AS at, CASE WHEN c."source" = 'landed' THEN b."issuedOn" END AS day, b."id" IS NOT NULL AS landed, c."valueChange"::float8 AS value, c."openingValue"::float8 AS opening, p."name" || COALESCE(' (' || v."name" || ')', '') AS product, c."reference" FROM "ProductCostChange" c LEFT JOIN "Product" p ON p."id" = c."productId" LEFT JOIN "ProductVariant" v ON v."id" = c."variantId" LEFT JOIN "SupplierBill" b ON c."source" IN ('landed', 'landed_void') AND b."number" = c."reference"
  WHERE c."valueChange" <> 0 AND GREATEST(abs(c."valueChange"), c."openingValue", abs(c."valueChange" - c."openingValue")) <= ${LARGEST} AND 'cost:' || c."id" > ${after} AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'cost:' || c."id") ORDER BY 'cost:' || c."id" LIMIT ${BATCH}`)
  .map(c => costPosting({ ...c, date: c.day ? day(c.day) : dayIn(c.at, timeZone), memo: [c.product, c.reference].filter(Boolean).join(' \u00b7 ') }))
// What a sale, and undoing it, did to the value of the stock.
const MOVED = (key: Prisma.Sql) => Prisma.sql`(SELECT COALESCE(sum(COALESCE(m."value", m."quantity"::bigint * m."unitCost")), 0)::float8 FROM "InventoryMovement" m WHERE m."referenceId" = ${key})`
// One voided before it was ever posted still posts what its goods cost more or less when they came back.
const findInvoices: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<(Omit<Voidable, 'supplier'> & { customer: string; total: number; vat: number; stock: number })[]>`
  SELECT x."id", x."number", c."name" AS customer, x."issuedOn" AS date, x."voidedAt", x."total", x."vatAmount" AS vat, ${MOVED(Prisma.sql`'invoice:' || x."id"`)} AS stock FROM "CustomerInvoice" x JOIN "Customer" c ON c."id" = x."userId"
  WHERE 'inv:' || x."id" > ${after} AND (${due(Prisma.sql`'inv:' || x."id"`)} OR (x."voidedAt" IS NOT NULL AND ${MOVED(Prisma.sql`'invoice:' || x."id"`)} <> 0 AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'inv:' || x."id")))
  ORDER BY 'inv:' || x."id" LIMIT ${BATCH}`).map(r => invoicePosting({ ...r, date: r.voidedAt ? dayIn(r.voidedAt, timeZone) : day(r.date), voided: !!r.voidedAt }))
const findCreditNotes: Finder = async (tx, after) => (await tx.$queryRaw<{ id: string; number: string; customer: string; date: Date; total: number; vat: number; stock: number }[]>`
  SELECT x."id", x."number", c."name" AS customer, x."issuedOn" AS date, x."total", x."vatAmount" AS vat, ${MOVED(Prisma.sql`'creditnote:' || x."id"`)} AS stock FROM "CreditNote" x JOIN "Customer" c ON c."id" = x."userId"
  WHERE 'cn:' || x."id" > ${after} AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'cn:' || x."id") ORDER BY 'cn:' || x."id" LIMIT ${BATCH}`).map(r => creditNotePosting({ ...r, date: day(r.date) }))
const findCustomerMoney: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; number: string | null; customer: string; date: Date; voidedAt: Date | null; amount: number; method: string | null; type: string }[]>`
  SELECT x."id", x."number", c."name" AS customer, x."onDay" AS date, x."voidedAt", x."amount", x."method", x."type" FROM "CustomerAccountEntry" x JOIN "Customer" c ON c."id" = x."userId"
  WHERE x."type" IN ('PAYMENT', 'PAYOUT', 'WRITE_OFF') AND 'cust:' || x."id" > ${after} AND ${due(Prisma.sql`'cust:' || x."id"`)} ORDER BY 'cust:' || x."id" LIMIT ${BATCH}`).map(r => customerEntryPosting({ ...r, date: r.voidedAt ? dayIn(r.voidedAt, timeZone) : day(r.date), voided: !!r.voidedAt }))
// The till. None of these ever change, so each is posted once, on the day it happened where the company is.
const NEW = (prefix: string, after: string) => Prisma.sql`${prefix} || x."id" > ${after} AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = ${prefix} || x."id") ORDER BY ${prefix} || x."id" LIMIT ${BATCH}`
const MONEY = (column: Prisma.Sql) => Prisma.sql`(SELECT COALESCE(jsonb_agg(jsonb_build_object('method', t."method", 'amount', t."amount")), '[]'::jsonb) FROM "TillPayment" t WHERE t.${column} = x."id")`
type TillRow = { id: string; number: string; at: Date; total: number; vat: number; stock: number; money: { method: string; amount: number }[] }
const findSales: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<TillRow[]>`
  SELECT x."id", x."orderNumber" AS number, x."createdAt" AS at, x."grandTotal" AS total, x."taxTotal" AS vat, ${MOVED(Prisma.sql`'sale:' || x."id"`)} AS stock, ${MONEY(Prisma.sql`"orderId"`)} AS money FROM "Order" x WHERE x."channel" = 'pos' AND ${NEW('sale:', after)}`).map(r => salePosting({ ...r, date: dayIn(r.at, timeZone) }))
const findSaleReturns: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<(TillRow & { sale: string })[]>`
  SELECT x."id", x."number", o."orderNumber" AS sale, x."createdAt" AS at, x."refundAmount" AS total, x."vatAmount" AS vat, ${MOVED(Prisma.sql`'salereturn:' || x."id"`)} AS stock, ${MONEY(Prisma.sql`"returnId"`)} AS money FROM "ReturnRequest" x JOIN "Order" o ON o."id" = x."orderId" WHERE x."posShiftId" IS NOT NULL AND ${NEW('salereturn:', after)}`).map(r => saleReturnPosting({ ...r, date: dayIn(r.at, timeZone) }))
const findTillCash: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; type: string; at: Date; reason: string; value: number }[]>`
  SELECT x."id", x."type", x."createdAt" AS at, x."reason", x."value" FROM "PosCashMovement" x WHERE x."value" <> 0 AND ${NEW('tillcash:', after)}`).map(r => tillCashPosting({ ...r, date: dayIn(r.at, timeZone) }))
const findTillCloses: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; number: string; at: Date; difference: number }[]>`
  SELECT x."id", x."number", x."closedAt" AS at, x."difference" FROM "PosShift" x WHERE x."difference" <> 0 AND ${NEW('tillclose:', after)}`).map(r => tillClosePosting({ ...r, date: dayIn(r.at, timeZone) }))
const findGiftCards: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; type: string; last4: string; at: Date; amount: number; method: string | null }[]>`
  SELECT x."id", x."type", g."last4", x."createdAt" AS at, x."amount", x."method" FROM "GiftCardEntry" x JOIN "GiftCard" g ON g."id" = x."cardId" WHERE x."amount" <> 0 AND ${NEW('gift:', after)}`).map(r => giftCardPosting({ ...r, date: dayIn(r.at, timeZone) }))
const findPoints: Finder = async (tx, after, { timeZone }) => (await tx.$queryRaw<{ id: string; customer: string; at: Date; points: number }[]>`
  SELECT x."id", c."name" AS customer, x."createdAt" AS at, x."points" FROM "PointEntry" x JOIN "Customer" c ON c."id" = x."customerId" WHERE ${NEW('points:', after)}`).map(r => pointsPosting({ ...r, date: dayIn(r.at, timeZone) }))
const FINDERS: Finder[] = [findStock, findDeliveries, findBills, findSupplierPayments, findSupplierReturns, findCostChanges, findInvoices, findCreditNotes, findCustomerMoney, findSales, findSaleReturns, findTillCash, findTillCloses, findGiftCards, findPoints]

// Held until the transaction ends. Closing a month takes it too.
export async function lockLedger(tx: Tx) { await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ledger'))` }

// Posts what these documents have not posted yet. The ledger lock is already held.
export async function postDocuments(tx: Tx, postings: Posting[], context: { currency: string; today: string; actorId: string | null }): Promise<number> {
  if (!postings.length) return 0
  const accounts = await tx.ledgerAccount.findMany({ where: { systemKey: { not: null } }, select: { id: true, systemKey: true } }), idOf = new Map(accounts.map(a => [a.systemKey!, a.id]))
  const closed = new Set((await tx.accountingPeriodClose.findMany({ select: { month: true } })).map(m => m.month))
  const before = await tx.$queryRaw<{ key: string; account: string; net: bigint }[]>`SELECT e."documentKey" AS key, COALESCE(a."systemKey", a."id") AS account, sum(l."debit"::bigint - l."credit")::bigint AS net
    FROM "JournalEntry" e JOIN "JournalLine" l ON l."entryId" = e."id" JOIN "LedgerAccount" a ON a."id" = l."accountId" WHERE e."documentKey" IN (SELECT jsonb_array_elements_text(${JSON.stringify(postings.map(p => p.documentKey))}::jsonb)) GROUP BY 1, 2`
  const posted = new Map<string, Map<string, number>>()
  for (const r of before) posted.set(r.key, (posted.get(r.key) ?? new Map()).set(r.account, Number(r.net)))
  const due = postings.flatMap(p => { const lines = delta(p.lines, posted.get(p.documentKey) ?? new Map()); return lines.length ? [{ ...p, lines }] : [] })
  if (!due.length) return 0
  // The database refuses these too, but only when the transaction ends and without saying which document it was.
  for (const p of due) if (!isBalanced(p.lines) || p.lines.some(l => !idOf.has(l.account))) throw new Error(`The posting of ${p.documentKey} does not balance or names an unknown account`)
  const [{ value }] = await tx.$queryRaw<{ value: number }[]>`INSERT INTO "Counter" ("name", "value", "updatedAt") VALUES ('journalEntry', ${due.length}, now())
    ON CONFLICT ("name") DO UPDATE SET "value" = "Counter"."value" + ${due.length}, "updatedAt" = now() RETURNING "value"`
  const entries = due.map((p, i) => {
    const { date, lateFrom } = entryDate(p.date, closed, context.today)
    return { lines: p.lines, row: { id: crypto.randomUUID(), number: `JE-${String(value - due.length + 1 + i).padStart(6, '0')}`, date: new Date(`${date}T00:00:00Z`), lateFrom: lateFrom ? new Date(`${lateFrom}T00:00:00Z`) : null, memo: p.memo.slice(0, 300), source: p.source, documentKey: p.documentKey, currency: context.currency, createdById: context.actorId } }
  })
  await tx.journalEntry.createMany({ data: entries.map(e => e.row) })
  await tx.journalLine.createMany({ data: entries.flatMap(e => e.lines.map(l => ({ entryId: e.row.id, accountId: idOf.get(l.account)!, debit: l.debit ?? 0, credit: l.credit ?? 0 }))) })
  return due.length
}

export type Run = { ranAt: string; entries: number }
export async function syncBooks(actorId: string | null = null): Promise<Run> {
  const { timeZone, currency } = await getCompanyProfile(), today = await companyToday(), ranAt = new Date().toISOString()
  let entries = 0
  for (const find of FINDERS) for (let after = '', more = true; more;) {
    const found = await db.$transaction(async tx => {
      await lockLedger(tx)
      const postings = await find(tx, after, { timeZone })
      return { keys: postings.map(p => p.documentKey), entries: await postDocuments(tx, postings, { currency, today, actorId }) }
    }, TIMES)
    entries += found.entries; after = found.keys.at(-1) ?? after; more = found.keys.length === BATCH
  }
  const value = JSON.stringify({ ranAt, entries } satisfies Run)
  await db.setting.upsert({ where: { key: LAST_RUN }, create: { key: LAST_RUN, value }, update: { value } })
  return { ranAt, entries }
}
export async function lastRun(): Promise<Run | null> {
  const row = await db.setting.findUnique({ where: { key: LAST_RUN }, select: { value: true } })
  try { return row?.value ? JSON.parse(row.value) as Run : null } catch { return null }
}
