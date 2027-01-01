// The books, the arithmetic. No database here: lib/accounting-sync.ts reads the company's records and writes entries;
// this says what each record should have posted, and the difference from what it did post.
//
// Every posting is double-entry, in whole cents of the company's currency. A record's "document" (a delivery, a stock
// take...) has a key. The posting run compares what the document should have posted with what it already did and posts
// only the difference: a first run posts everything, a voided bill gets a reversing entry, a repeated run posts nothing.

// The accounts the posting run needs (LedgerAccount.systemKey), made by the first migration.
export const ACCOUNT_KEYS = ['cash', 'bank', 'card', 'receivable', 'vat_input', 'staff_advances', 'stock', 'fixed_assets', 'accumulated_depreciation', 'payable', 'prepaid', 'credit', 'tax', 'equity', 'drawings', 'sales', 'delivery', 'discounts', 'refunds', 'asset_disposal', 'gift_unused', 'points',
  'cogs', 'stock_adjustments', 'running_costs', 'wages', 'supplier_costs', 'petty_cash', 'over_short', 'loyalty', 'bad_debts', 'bank_charges', 'depreciation', 'rounding'] as const
export type AccountKey = typeof ACCOUNT_KEYS[number]
export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE'
// What an entry came from. `memo` says which one; the page adds these words in the reader's language.
export const ENTRY_SOURCES = ['opening_stock', 'stock_take', 'stock_change', 'transfer_missing', 'delivery', 'bill', 'supplier_payment', 'supplier_return', 'cost_change', 'invoice', 'customer_payment', 'credit_note', 'payout', 'write_off', 'till_sale', 'till_return', 'till_cash', 'till_close', 'gift_card', 'points'] as const
export type EntrySource = typeof ENTRY_SOURCES[number]
export type Line = { account: AccountKey; debit?: number; credit?: number }
// A document's wanted lines on its own day. No lines = it should have posted nothing (a voided bill).
export type Posting = { documentKey: string; source: EntrySource; date: string; memo: string; lines: Line[] }

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
export const isBalanced = (lines: Line[]) => sum(lines.map(l => l.debit || 0)) === sum(lines.map(l => l.credit || 0))
// Net per account (debit +, credit -).
export function net(lines: Line[]) {
  const out = new Map<string, number>()
  for (const l of lines) out.set(l.account, (out.get(l.account) || 0) + (l.debit || 0) - (l.credit || 0))
  return out
}
// What a document still has to post: wanted minus posted, for each account. Both balance, so the difference does too.
export function delta(wanted: Line[], posted: ReadonlyMap<string, number>): Line[] {
  const w = net(wanted), out: Line[] = []
  for (const k of [...new Set([...w.keys(), ...posted.keys()])].sort() as AccountKey[]) {
    const d = (w.get(k) || 0) - (posted.get(k) || 0)
    if (d > 0) out.push({ account: k, debit: d })
    else if (d < 0) out.push({ account: k, credit: -d })
  }
  return out
}
// The day an entry is dated: its own, or today when that month is closed.
export const entryDate = (own: string, closed: ReadonlySet<string>, today: string) => closed.has(own.slice(0, 7)) ? { date: today, lateFrom: own } : { date: own, lateFrom: null }

// ---- What each record posts ----
// Stock found (+) or lost (-), at what it cost. What was on the shelves when the company started is not a gain: it is
// what the owner brought.
export function stockPosting(d: { documentKey: string; source: 'opening_stock' | 'stock_take' | 'stock_change' | 'transfer_missing'; date: string; memo: string; value: number }): Posting {
  const { value, ...own } = d, v = Math.abs(value), other: AccountKey = d.source === 'opening_stock' ? 'equity' : 'stock_adjustments'
  return { ...own, lines: !v ? [] : value > 0 ? [{ account: 'stock', debit: v }, { account: other, credit: v }] : [{ account: other, debit: v }, { account: 'stock', credit: v }] }
}
// Goods from a supplier: on the shelf, and owed. The VAT is not a cost, it is reclaimed.
export function deliveryPosting(r: { id: string; number: string; date: string; supplier: string | null; goods: number; vat: number }): Posting {
  return { documentKey: `purchase:${r.id}`, source: 'delivery', date: r.date, memo: named(r.number, r.supplier),
    lines: r.goods + r.vat <= 0 ? [] : [...(r.goods ? [{ account: 'stock' as const, debit: r.goods }] : []), ...(r.vat ? [{ account: 'vat_input' as const, debit: r.vat }] : []), { account: 'payable', credit: r.goods + r.vat }] }
}
const named = (...parts: (string | null)[]) => parts.filter(Boolean).join(' \u00b7 ')
// Where money that is not the till's goes in and out.
const moneyAccount = (method: string | null): AccountKey => method === 'CASH' || method === 'CASH_LBP' ? 'cash' : 'bank'
// A bill entered by hand. Freight and customs (`landed`) are part of what the goods cost: what is still in stock is taken
// back out of that account by the change of cost (costPosting). A delivery's bill posts nothing: the delivery did. `date`: the day it was voided, once it was.
export function billPosting(b: { id: string; number: string; supplier: string; date: string; total: number; vat: number; voided: boolean; landed?: boolean }): Posting {
  return { documentKey: `bill:${b.id}`, source: 'bill', date: b.date, memo: named(b.number, b.supplier),
    lines: b.voided ? [] : [{ account: b.landed ? 'cogs' : 'supplier_costs', debit: b.total - b.vat }, ...(b.vat ? [{ account: 'vat_input' as const, debit: b.vat }] : []), { account: 'payable', credit: b.total }] }
}
export function supplierPaymentPosting(p: { id: string; number: string; supplier: string; date: string; amount: number; method: string; voided: boolean }): Posting {
  // The credit of a return moves no money: the return itself takes it off what is owed.
  return { documentKey: `spay:${p.id}`, source: 'supplier_payment', date: p.date, memo: named(p.number, p.supplier), lines: p.voided || p.method === 'RETURN' ? [] : [{ account: 'payable', debit: p.amount }, { account: moneyAccount(p.method), credit: p.amount }] }
}
// Goods sent back, with their VAT; what the supplier didn't pay back at once comes off what is owed. They leave the shelf at
// what the stock costs (`stock`), which is not always what this supplier charged: the difference is a gain or a loss.
// A bill entered by hand had no goods (`stock` is null): it comes off the costs.
export function supplierReturnPosting(r: { id: string; number: string; supplier: string; date: string; total: number; vat: number; refund: number; refundMethod: string | null; stock: number | null }): Posting {
  const goods = r.total - r.vat, off = r.stock === null ? [{ account: 'supplier_costs' as const, credit: goods }] : [...(r.stock ? [{ account: 'stock' as const, credit: r.stock }] : []), ...signed('stock_adjustments', r.stock - goods)]
  return { documentKey: `sret:${r.id}`, source: 'supplier_return', date: r.date, memo: named(r.number, r.supplier), lines: [
    ...(r.total > r.refund ? [{ account: 'payable' as const, debit: r.total - r.refund }] : []), ...(r.refund ? [{ account: moneyAccount(r.refundMethod), debit: r.refund }] : []),
    ...off, ...(r.vat ? [{ account: 'vat_input' as const, credit: r.vat }] : [])] }
}

const signed = (account: AccountKey, n: number): Line[] => n > 0 ? [{ account, debit: n }] : n < 0 ? [{ account, credit: -n }] : []
// A new cost makes the stock worth more or less, so the books always say pieces x cost. `opening`: the part that was
// counted as opening stock before anyone said what it cost, which is the owner's.
export function costPosting(c: { id: string; date: string; memo: string; value: number; opening: number; landed?: boolean }): Posting {
  return { documentKey: `cost:${c.id}`, source: 'cost_change', date: c.date, memo: c.memo, lines: [...signed('stock', c.value), ...signed('equity', -c.opening), ...signed(c.landed ? 'cogs' : 'stock_adjustments', c.opening - c.value)] }
}

// ---- Selling ----
// An invoice: owed by the customer, earned without its VAT, and the goods out at what they cost. `stock`: what the invoice did to
// the value of the stock (less than zero: it left). Voided, the goods came back at what they cost by then, and only that
// difference stays.
export function invoicePosting(i: { id: string; number: string; customer: string; date: string; total: number; vat: number; stock: number; voided: boolean }): Posting {
  return { documentKey: `inv:${i.id}`, source: 'invoice', date: i.date, memo: named(i.number, i.customer), lines: [
    ...(i.voided ? [] : [{ account: 'receivable' as const, debit: i.total }, ...signed('sales', i.vat - i.total), ...signed('tax', -i.vat)]), ...signed('stock', i.stock), ...signed('cogs', -i.stock)] }
}
// Part of an invoice taken back, with its VAT; goods that came back are in stock again.
export function creditNotePosting(c: { id: string; number: string; customer: string; date: string; total: number; vat: number; stock: number }): Posting {
  return { documentKey: `cn:${c.id}`, source: 'credit_note', date: c.date, memo: named(c.number, c.customer), lines: [...signed('refunds', c.total - c.vat), ...signed('tax', c.vat), { account: 'receivable', credit: c.total }, ...signed('stock', c.stock), ...signed('cogs', -c.stock)] }
}
// Money in from a customer, given back to one, or given up on. A card's money is on its way to the bank until it arrives.
export function customerEntryPosting(e: { id: string; type: string; number: string | null; customer: string; date: string; amount: number; method: string | null; voided: boolean }): Posting {
  const source = e.type === 'PAYMENT' ? 'customer_payment' : e.type === 'PAYOUT' ? 'payout' : 'write_off', other: AccountKey = e.type === 'WRITE_OFF' ? 'bad_debts' : e.method === 'CARD' ? 'card' : moneyAccount(e.method)
  return { documentKey: `cust:${e.id}`, source, date: e.date, memo: named(e.number, e.customer), lines: e.voided ? [] : [...signed('receivable', e.amount), ...signed(other, -e.amount)] }
}

// ---- The till ----
// Money through a drawer. A card's is on its way to the bank; what goes on an account is owed. In an exchange the return and the new sale
// each have a side of it, which come to nothing together.
const TILL_MONEY = { CASH: 'cash', CASH_LBP: 'cash', CARD: 'card', BANK_TRANSFER: 'bank', ACCOUNT: 'receivable', GIFT_CARD: 'credit', POINTS: 'points', EXCHANGE: 'credit' } as const
type TillMoney = { method: string; amount: number }[]
const tillLines = (money: TillMoney) => money.flatMap(m => signed(TILL_MONEY[m.method as keyof typeof TILL_MONEY], m.amount))
// A sale: paid, earned without its VAT, and the goods out at what they cost.
export function salePosting(s: { id: string; number: string; date: string; total: number; vat: number; stock: number; money: TillMoney }): Posting {
  return { documentKey: `sale:${s.id}`, source: 'till_sale', date: s.date, memo: s.number, lines: [...tillLines(s.money), ...signed('sales', s.vat - s.total), ...signed('tax', -s.vat), ...signed('stock', s.stock), ...signed('cogs', -s.stock)] }
}
export function saleReturnPosting(r: { id: string; number: string; sale: string; date: string; total: number; vat: number; stock: number; money: TillMoney }): Posting {
  return { documentKey: `salereturn:${r.id}`, source: 'till_return', date: r.date, memo: named(r.number, r.sale), lines: [...signed('refunds', r.total - r.vat), ...signed('tax', r.vat), ...tillLines(r.money), ...signed('stock', r.stock), ...signed('cogs', -r.stock)] }
}
// Cash put in a drawer by the owner, or taken out: for an expense, for the bank, or by the owner. `value`: + in, - out.
export function tillCashPosting(c: { id: string; type: string; date: string; reason: string; value: number }): Posting {
  const other: AccountKey = c.type === 'PETTY_CASH' ? 'petty_cash' : c.type === 'DEPOSIT' ? 'bank' : c.type === 'WITHDRAWAL' ? 'drawings' : 'equity'
  return { documentKey: `tillcash:${c.id}`, source: 'till_cash', date: c.date, memo: c.reason, lines: [...signed('cash', c.value), ...signed(other, -c.value)] }
}
// What a drawer was over or short when it was counted, dollars and pounds together.
export function tillClosePosting(s: { id: string; number: string; date: string; difference: number }): Posting {
  return { documentKey: `tillclose:${s.id}`, source: 'till_close', date: s.date, memo: s.number, lines: [...signed('cash', s.difference), ...signed('over_short', -s.difference)] }
}
// A gift card: money taken for it is owed to whoever holds it. One given for nothing is a discount; what is left when it is closed is earned.
export function giftCardPosting(c: { id: string; type: string; last4: string; date: string; amount: number; method: string | null }): Posting {
  const other: AccountKey = c.type === 'SOLD' ? TILL_MONEY[c.method as keyof typeof TILL_MONEY] : c.type === 'GIVEN' ? 'discounts' : 'gift_unused'
  return { documentKey: `gift:${c.id}`, source: 'gift_card', date: c.date, memo: `\u2026${c.last4}`, lines: [...signed(other, c.amount), ...signed('credit', -c.amount)] }
}
// Loyalty points earned or given are owed to the customer and cost the company; taken back, they are not any more. One point is one cent.
export function pointsPosting(p: { id: string; customer: string; date: string; points: number }): Posting {
  return { documentKey: `points:${p.id}`, source: 'points', date: p.date, memo: p.customer, lines: [...signed('loyalty', p.points), ...signed('points', -p.points)] }
}

// ---- Reading ----
export type Balance = { id: string; code: string; name: string; type: AccountType; systemKey: string | null; debit: number; credit: number }
// Each account's balance on one side only, and the two totals, which are always equal.
export function trialBalance(accounts: Balance[]) {
  const rows = accounts.map(a => ({ ...a, debit: Math.max(0, a.debit - a.credit), credit: Math.max(0, a.credit - a.debit) }))
  return { rows, debit: sum(rows.map(r => r.debit)), credit: sum(rows.map(r => r.credit)) }
}
