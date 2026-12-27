import { Prisma } from '@prisma/client'
import type { AccountType, Balance } from '@/lib/accounting'
import { LARGEST, STOCK_DOCUMENTS } from '@/lib/accounting-sync'
import { COST } from '@/lib/costs'
import { db } from '@/lib/prisma'
import { HELD } from '@/lib/stock-value'

// The books, read.
export async function balances(): Promise<Balance[]> {
  const rows = await db.$queryRaw<{ id: string; code: string; name: string; type: AccountType; systemKey: string | null; debit: bigint; credit: bigint }[]>`
    SELECT a."id", a."code", a."name", a."type"::text AS type, a."systemKey", COALESCE(l.debit, 0)::bigint AS debit, COALESCE(l.credit, 0)::bigint AS credit
    FROM "LedgerAccount" a LEFT JOIN (SELECT "accountId", sum("debit") AS debit, sum("credit") AS credit FROM "JournalLine" GROUP BY 1) l ON l."accountId" = a."id" ORDER BY a."code"`
  return rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) }))
}

// What the posting run had to leave out, so nobody takes the books for complete: stock that nobody said the cost of,
// and amounts larger than one entry holds.
export async function leftOut(show = 20) {
  const [items, [big]] = await Promise.all([
    db.$queryRaw<{ id: string; name: string; total: number }[]>`SELECT p."id", p."name", (count(*) OVER ())::int AS total FROM "Product" p
      WHERE EXISTS (SELECT 1 FROM ${HELD} h LEFT JOIN "ProductVariant" v ON v."id" = h."variantId" WHERE h."productId" = p."id" AND ${COST} IS NULL) ORDER BY p."name", p."id" LIMIT ${show}`,
    db.$queryRaw<{ n: number }[]>`SELECT ((SELECT count(*) FROM ${STOCK_DOCUMENTS} d WHERE abs(d.value) > ${LARGEST}) + (SELECT count(*) FROM "PurchaseReceipt" WHERE "goodsTotal"::bigint + "vatAmount" > ${LARGEST}) + (SELECT count(*) FROM "ProductCostChange" WHERE GREATEST(abs("valueChange"), "openingValue", abs("valueChange" - "openingValue")) > ${LARGEST}))::int AS n`,
  ])
  return { noCost: { items, total: items[0]?.total ?? 0 }, tooLarge: big.n }
}

export type EntryFilter = { account?: string; from?: Date; to?: Date }
export async function entries(filter: EntryFilter, page: number, size: number) {
  const where: Prisma.JournalEntryWhereInput = { ...(filter.account ? { lines: { some: { accountId: filter.account } } } : {}), ...(filter.from || filter.to ? { date: { gte: filter.from, lte: filter.to } } : {}) }
  const total = await db.journalEntry.count({ where }), pages = Math.max(1, Math.ceil(total / size)), at = Math.min(pages, Math.max(1, page))
  const rows = await db.journalEntry.findMany({ where, include: { lines: { include: { account: true } } }, orderBy: [{ date: 'desc' }, { number: 'desc' }], skip: (at - 1) * size, take: size })
  return { total, pages, page: at, rows: rows.map(e => ({ ...e, lines: e.lines.sort((a, b) => b.debit - a.debit || a.account.code.localeCompare(b.account.code)) })) }
}

// The page that shows what an entry came from.
export async function recordLinks(keys: string[]): Promise<Map<string, string>> {
  const ids = (prefix: string) => keys.filter(k => k.startsWith(prefix)).map(k => k.slice(prefix.length)), moves = [...ids('invmove:'), ...ids('latecost:')], receipts = ids('purchase:'), asked = new Set(keys), out = new Map<string, string>()
  for (const [prefix, path] of [['stocktake:', 'stock-takes'], ['opening:', 'stock-takes'], ['transfer:', 'transfers']] as const) for (const id of ids(prefix)) out.set(prefix + id, `/admin/${path}/${id}`)
  for (const id of ids('bill:')) out.set(`bill:${id}`, `/admin/bills/${id}`)
  const paid = ids('spay:'), returned = ids('sret:'), costs = ids('cost:')
  const credited = ids('cn:'), money = ids('cust:')
  for (const id of ids('inv:')) out.set(`inv:${id}`, `/admin/invoices/${id}`)
  const [moved, received, payments, returns, changes, credits, entered] = await Promise.all([
    moves.length ? db.inventoryMovement.findMany({ where: { id: { in: moves } }, select: { id: true, inventory: { select: { productId: true } } } }) : [],
    receipts.length ? db.purchaseReceipt.findMany({ where: { id: { in: receipts } }, select: { id: true, purchaseOrderId: true } }) : [],
    paid.length ? db.supplierPayment.findMany({ where: { id: { in: paid } }, select: { id: true, supplierId: true } }) : [],
    returned.length ? db.supplierReturn.findMany({ where: { id: { in: returned } }, select: { id: true, billId: true } }) : [],
    costs.length ? db.productCostChange.findMany({ where: { id: { in: costs } }, select: { id: true, productId: true } }) : [],
    credited.length ? db.creditNote.findMany({ where: { id: { in: credited } }, select: { id: true, invoiceId: true } }) : [],
    money.length ? db.customerAccountEntry.findMany({ where: { id: { in: money } }, select: { id: true, userId: true } }) : [],
  ])
  for (const id of ids('sale:')) out.set(`sale:${id}`, `/admin/till/sales/${id}`)
  for (const id of ids('tillclose:')) out.set(`tillclose:${id}`, `/admin/till/shifts/${id}`)
  const gifts = ids('gift:')
  if (gifts.length) for (const g of await db.giftCardEntry.findMany({ where: { id: { in: gifts } }, select: { id: true, cardId: true } })) out.set(`gift:${g.id}`, `/admin/gift-cards/${g.cardId}`)
  const points = ids('points:')
  if (points.length) for (const p of await db.pointEntry.findMany({ where: { id: { in: points } }, select: { id: true, customerId: true } })) out.set(`points:${p.id}`, `/admin/customers/${p.customerId}`)
  const back = ids('salereturn:'), cash = ids('tillcash:')
  if (back.length) for (const r of await db.returnRequest.findMany({ where: { id: { in: back } }, select: { id: true, orderId: true } })) out.set(`salereturn:${r.id}`, `/admin/till/sales/${r.orderId}`)
  if (cash.length) for (const m of await db.posCashMovement.findMany({ where: { id: { in: cash } }, select: { id: true, shiftId: true } })) out.set(`tillcash:${m.id}`, `/admin/till/shifts/${m.shiftId}`)
  for (const c of credits) out.set(`cn:${c.id}`, `/admin/invoices/${c.invoiceId}`)
  for (const e of entered) out.set(`cust:${e.id}`, `/admin/receivables/${e.userId}`)
  for (const p of payments) out.set(`spay:${p.id}`, `/admin/payables/${p.supplierId}`)
  for (const r of returns) out.set(`sret:${r.id}`, `/admin/bills/${r.billId}`)
  for (const c of changes) out.set(`cost:${c.id}`, `/admin/stock-value?view=changes&product=${encodeURIComponent(c.productId)}`)
  for (const m of moved) for (const key of [`invmove:${m.id}`, `latecost:${m.id}`]) if (asked.has(key)) out.set(key, `/admin/stock/${m.inventory.productId}`)
  for (const r of received) out.set(`purchase:${r.id}`, `/admin/purchase-orders/${r.purchaseOrderId}`)
  return out
}
