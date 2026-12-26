import { Prisma } from '@prisma/client'
import type { AccountType, Balance } from '@/lib/accounting'
import { LARGEST, STOCK_DOCUMENTS } from '@/lib/accounting-sync'
import { db } from '@/lib/prisma'

// The books, read.
export async function balances(): Promise<Balance[]> {
  const rows = await db.$queryRaw<{ id: string; code: string; name: string; type: AccountType; systemKey: string | null; debit: bigint; credit: bigint }[]>`
    SELECT a."id", a."code", a."name", a."type"::text AS type, a."systemKey", COALESCE(l.debit, 0)::bigint AS debit, COALESCE(l.credit, 0)::bigint AS credit
    FROM "LedgerAccount" a LEFT JOIN (SELECT "accountId", sum("debit") AS debit, sum("credit") AS credit FROM "JournalLine" GROUP BY 1) l ON l."accountId" = a."id" ORDER BY a."code"`
  return rows.map(r => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) }))
}

// What the posting run had to leave out, so nobody takes the books for complete: stock that came or went while its
// product had no cost, and amounts larger than one entry holds.
export async function leftOut(show = 20) {
  const [items, [big]] = await Promise.all([
    db.$queryRaw<{ id: string; name: string; changes: number; total: number }[]>`SELECT p."id", p."name", count(*)::int AS changes, (count(*) OVER ())::int AS total
      FROM "InventoryMovement" m JOIN "InventoryItem" i ON i."id" = m."inventoryId" JOIN "Product" p ON p."id" = i."productId"
      WHERE m."type" IN ('ADJUSTMENT', 'DAMAGE') AND m."unitCost" IS NULL AND m."quantity" <> 0 AND p."costPrice" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."documentKey" = 'latecost:' || m."id") GROUP BY p."id", p."name" ORDER BY p."name", p."id" LIMIT ${show}`,
    db.$queryRaw<{ n: number }[]>`SELECT ((SELECT count(*) FROM ${STOCK_DOCUMENTS} d WHERE abs(d.value) > ${LARGEST}) + (SELECT count(*) FROM "PurchaseReceipt" WHERE "goodsTotal"::bigint + "vatAmount" > ${LARGEST}))::int AS n`,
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
  const paid = ids('spay:'), returned = ids('sret:')
  const [moved, received, payments, returns] = await Promise.all([
    moves.length ? db.inventoryMovement.findMany({ where: { id: { in: moves } }, select: { id: true, inventory: { select: { productId: true } } } }) : [],
    receipts.length ? db.purchaseReceipt.findMany({ where: { id: { in: receipts } }, select: { id: true, purchaseOrderId: true } }) : [],
    paid.length ? db.supplierPayment.findMany({ where: { id: { in: paid } }, select: { id: true, supplierId: true } }) : [],
    returned.length ? db.supplierReturn.findMany({ where: { id: { in: returned } }, select: { id: true, billId: true } }) : [],
  ])
  for (const p of payments) out.set(`spay:${p.id}`, `/admin/payables/${p.supplierId}`)
  for (const r of returns) out.set(`sret:${r.id}`, `/admin/bills/${r.billId}`)
  for (const m of moved) for (const key of [`invmove:${m.id}`, `latecost:${m.id}`]) if (asked.has(key)) out.set(key, `/admin/stock/${m.inventory.productId}`)
  for (const r of received) out.set(`purchase:${r.id}`, `/admin/purchase-orders/${r.purchaseOrderId}`)
  return out
}
