import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { admin, twoCompanies } from './setup'
import { balances, leftOut, recordLinks } from '@/lib/accounting-server'
import { syncBooks } from '@/lib/accounting-sync'
import { companyToday, day } from '@/lib/batches'
import { runAsCompany } from '@/lib/company/current'
import { deleteCustomer } from '@/lib/customers'
import { addDays } from '@/lib/payables'
import * as prisma from '@/lib/prisma'
import { readProduct } from '@/lib/product-input'
import { createProduct } from '@/lib/products'
import { createCreditNote, createInvoice, customerStatement, findCustomers, invoiceList, invoicePage, linePrices, owedBy, owingList, receivePayment, saveTerms, voidEntry, voidInvoice, writeOff } from '@/lib/receivables-server'
import { lineAmounts } from '@/lib/receivables'
import { adjustStock, type Unit } from '@/lib/stock'
import { UserError } from '@/lib/user-error'
import { addLines } from '@/lib/vat'
import { guardWrites } from './guard'

const db = guardWrites(prisma.db), ME = 'someone'
const world = twoCompanies(async () => { await db.storeLocation.create({ data: { id: 'shop', name: 'Shop', handle: 'shop', isDefault: true } }); await db.companyProfile.update({ where: { id: 1 }, data: { vatBps: 1100, pricesWithVat: true } }) })
const inA = (work: () => Promise<void>) => () => runAsCompany(world.a, work)
const key = (k: string) => (e: unknown) => e instanceof UserError && e.key === k
const sql = (q: string) => admin(q, world.a.databaseUrl), ref = () => crypto.randomUUID()
let made = 0
const customer = async (name: string, more: object = {}) => (await db.customer.create({ data: { name, code: `T-${++made}`, ...more } })).id
const make = async (sku: string, stock = 0, more: object = {}): Promise<Unit> => {
  const unit = { productId: (await createProduct(readProduct({ name: `Item ${sku}`, sku, basePrice: 1110, costPrice: 400, status: 'ACTIVE', ...more }))).id, variantId: null }
  if (stock) await adjustStock(ME, { unit, locationId: 'shop', kind: 'add', quantity: stock, reason: 'found', seen: undefined })
  return unit
}
const onHand = async (u: Unit) => (await db.inventoryItem.findFirst({ where: { ...u, locationId: 'shop' } }))?.quantity ?? 0
type L = { quantity: number; unitPrice: number; vat?: boolean; discountPercent?: number; measure?: string; pack?: { name: string; size: number } | null; productId?: string; variantId?: string | null; description?: string }
const total = async (lines: L[]) => { const p = await db.companyProfile.findUniqueOrThrow({ where: { id: 1 } }); return addLines(lines.map(l => lineAmounts({ ...l, pack: l.pack ?? null, measure: l.measure ?? 'PIECE', discountBps: (l.discountPercent ?? 0) * 100, vatBps: l.vat ? p.vatBps : 0 }, p.pricesWithVat)), p.pricesWithVat).total }
const input = async (customerId: string, lines: L[], more: object = {}) => ({ clientRef: ref(), customerId, locationId: 'shop', lines, total: await total(lines), ...more })
const invoice = async (customerId: string, lines: L[], more: object = {}) => (await createInvoice(ME, await input(customerId, lines, more))).invoice
const work = (unitPrice: number, vat = false): L => ({ description: 'Work', quantity: 1, unitPrice, vat })
const pay = async (customerId: string, amount: number, more: object = {}) => (await receivePayment(ME, { clientRef: ref(), customerId, amount, method: 'CASH', ...more })).payment
const states = async (customerId: string) => Object.fromEntries((await invoiceList({ q: '', customerId, view: 'all', today: await companyToday(), page: 1, size: 50 })).rows.map(r => [r.total, [r.paid, r.status]]))
const credit = async (id: string, counts: number[], more: object = {}) => { const { lines } = (await invoicePage(id))!; return (await createCreditNote(ME, id, { clientRef: ref(), reason: 'came back', goods: true, lines: counts.map((quantity, i) => ({ id: lines[i].id, quantity })), ...more })).note }
const books = async () => { await syncBooks(); return Object.fromEntries((await balances()).map(a => [a.systemKey!, a.debit - a.credit])) }
const diff = async (work: () => Promise<unknown>) => { const before = await books(); await work(); const after = await books(); assert.equal((await syncBooks()).entries, 0, 'a second run posts nothing'); return Object.fromEntries(Object.keys(after).map(k => [k, after[k] - before[k]] as const).filter(([, n]) => n)) }

describe('invoices', () => {
  it('VAT per line, their days to pay, the stock out and the books right; the same save twice makes one', inA(async () => {
    const c = await customer('Terms'), x = await make('V1', 20), y = await make('V2', 5); await saveTerms(ME, c, { days: 30, limit: null })
    const data = await input(c, [{ ...x, quantity: 3, unitPrice: 1110, vat: true }, { ...y, quantity: 1, unitPrice: 500 }, work(100, true)], { issuedOn: '2026-11-10', reference: ' PO 9 ' })
    const changes = await diff(async () => { const { invoice: i } = await createInvoice(ME, data); assert.match(i.number, /^INV-\d{5}$/); assert.deepEqual([i.total, i.vatAmount, i.reference, day(i.dueOn), i.locationId], [3930, 340, 'PO 9', '2026-12-10', 'shop']) })
    assert.deepEqual(changes, { receivable: 3930, sales: -3590, tax: -340, stock: -1600, cogs: 1600 }); assert.deepEqual([await onHand(x), await onHand(y)], [17, 4])
    assert.equal((await createInvoice(ME, data)).again, true); assert.equal(await onHand(x), 17)
    const same = { ...data, clientRef: ref() }, both = await Promise.all([1, 2, 3, 4].map(() => createInvoice(ME, same))); assert.equal(new Set(both.map(b => b.invoice.id)).size, 1); assert.equal(await onHand(x), 14)
  }))
  it('VAT on top, and packs and kilos at a discount', inA(async () => {
    await db.companyProfile.update({ where: { id: 1 }, data: { pricesWithVat: false } })
    try {
      const c = await customer('On top'), box = await make('B1', 30, { packs: [{ name: 'Box', size: 12, price: null }] }), loose = await make('K1', 5000, { measure: 'KG' })
      const i = await invoice(c, [{ ...box, quantity: 24, unitPrice: 10_000, pack: { name: 'Box', size: 12 }, vat: true, discountPercent: 10 }, { ...loose, measure: 'KG', quantity: 1500, unitPrice: 333, vat: false }])
      assert.deepEqual([i.total, i.vatAmount, i.vatIncluded], [18_000 + 1980 + 500, 1980, false]); assert.deepEqual([await onHand(box), await onHand(loose)], [6, 3500]); assert.deepEqual((await invoicePage(i.id))!.lines.map(l => [l.packName, l.total]), [['Box', 18_000], [null, 500]])
      const n = await credit(i.id, [12, 0]); assert.deepEqual([n.total, n.vatAmount], [9990, 990]); assert.equal(await onHand(box), 18)
    } finally { await db.companyProfile.update({ where: { id: 1 }, data: { pricesWithVat: true } }) }
  }))
  it('refuses what an invoice can’t be, and leaves nothing behind', inA(async () => {
    const c = await customer('Strict'), x = await make('S1', 2), ok = await input(c, [{ ...x, quantity: 1, unitPrice: 100 }]), no = (more: object, k: string) => assert.rejects(createInvoice(ME, { ...ok, ...more }), key(k), k)
    await no({ customerId: 'x' }, 'customers.err.gone'); await no({ lines: [] }, 'invoices.err.empty'); await no({ total: 99 }, 'invoices.err.changed'); await no({ issuedOn: addDays(await companyToday(), 1) }, 'bills.err.future'); await no({ issuedOn: '2026-05-10', dueOn: '2026-05-09' }, 'bills.err.due'); await no({ lbpRate: 5 }, 'receive.err.rate')
    await no({ lines: [{ ...x, quantity: 1, unitPrice: 100, discountPercent: 101 }] }, 'invoices.err.discount'); await no({ lines: [{ quantity: 1, unitPrice: 5 }] }, 'bills.err.description'); await no({ lines: [{ ...x, quantity: 1, unitPrice: -1 }] }, 'bills.err.amount'); await no({ paid: { method: 'CASH', amount: 101 } }, 'invoices.err.paid')
    await no({ lines: [{ ...x, quantity: 2, unitPrice: 100, pack: { name: 'Box', size: 2 } }], total: 200 }, 'packs.err.gone')
    await assert.rejects(invoice(c, [{ ...x, quantity: 3, unitPrice: 100 }]), e => e instanceof UserError)
    await db.customer.update({ where: { id: c }, data: { active: false } }); await no({}, 'invoices.err.off')
    assert.equal(await db.customerInvoice.count({ where: { userId: c } }), 0); assert.equal(await onHand(x), 2); assert.equal(await db.customerAccountEntry.count({ where: { userId: c } }), 0)
  }))
  it('two people selling the last one: one sells it', inA(async () => {
    const x = await make('LAST', 1), [a, b] = [await customer('One'), await customer('Two')], both = await Promise.allSettled([a, b].map(c => invoice(c, [{ ...x, quantity: 1, unitPrice: 100 }]))); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await onHand(x), 0)
  }))
  it('over the limit is asked about, also when two are made at once', inA(async () => {
    const c = await customer('Limited'); await saveTerms(ME, c, { days: 0, limit: 1000 }); await invoice(c, [work(400)]); await assert.rejects(invoice(c, [work(700)]), (e: unknown) => key('invoices.err.limit')(e) && (e as { code?: string }).code === 'OVER_LIMIT')
    const both = await Promise.allSettled([invoice(c, [work(500)]), invoice(c, [work(500)])]); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1)
    await invoice(c, [work(700)], { anyway: true }); await invoice(c, [work(2000)], { paid: { method: 'CASH', amount: 2000 }, anyway: true }); assert.equal((await owedBy(db, c)).owed, 1600)
    await assert.rejects(saveTerms(ME, c, { days: 400, limit: 0 }), key('terms.err.days'))
  }))
  it('voiding puts the goods back, frees what was paid, and undoes the books', inA(async () => {
    const c = await customer('Voider'), x = await make('W1', 10); let id = ''
    const all = await diff(async () => { const i = await invoice(c, [{ ...x, quantity: 4, unitPrice: 1110, vat: true }], { paid: { method: 'CARD', amount: 4440 } }); id = i.id; await books(); await voidInvoice(ME, id, 'entered twice') })
    assert.deepEqual(all, { card: 4440, receivable: -4440 }); assert.equal(await onHand(x), 10); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 4440 }); assert.deepEqual(await states(c), { 4440: [0, 'VOID'] })
    await assert.rejects(voidInvoice(ME, id, 'again'), key('bills.err.voided')); await assert.rejects(pay(c, 5, { invoiceId: id, ahead: true }), key('bills.err.voided')); await assert.rejects(credit(id, [1]), key('bills.err.voided'))
    // Voided before the books were ever brought up to date.
    assert.deepEqual(await diff(async () => { const i = await invoice(c, [{ ...x, quantity: 1, unitPrice: 1110 }]); await voidInvoice(ME, i.id, 'a mistake') }), {})
  }))
})
describe('payments', () => {
  it('one that names an invoice pays it; the rest pays the oldest; more than is owed is a deposit', inA(async () => {
    const c = await customer('Order'), [old] = [await invoice(c, [work(3000)], { issuedOn: '2026-08-01' })], late = await invoice(c, [work(5000)], { issuedOn: '2026-08-10' }); await pay(c, 6000, { invoiceId: late.id }); assert.deepEqual(await states(c), { 3000: [1000, 'PART_PAID'], 5000: [5000, 'PAID'] })
    await assert.rejects(pay(c, 2001), key('receive.err.more')); await pay(c, 2500, { ahead: true }); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 500 }); await invoice(c, [work(800)]); assert.deepEqual((await states(c))[800], [500, 'PART_PAID'])
    const other = await customer('Other'); await assert.rejects(pay(other, 5, { invoiceId: old.id, ahead: true }), key('invoices.err.gone')); await assert.rejects(pay(c, 5, { method: 'RETURN' }), key('bills.err.method')); await assert.rejects(deleteCustomer(c), e => e instanceof UserError)
  }))
  it('pounds are kept as they were handed over, with their rate', inA(async () => {
    const c = await customer('Pounds'); await invoice(c, [work(10_000)]); let id = ''
    assert.deepEqual(await diff(async () => { id = (await receivePayment(ME, { clientRef: ref(), customerId: c, method: 'CASH_LBP', lbp: 4_475_000, rate: 89_500 })).payment.id }), { cash: 5000, receivable: -5000 })
    const p = await db.customerAccountEntry.findUniqueOrThrow({ where: { id } }); assert.deepEqual([p.amount, p.lbp, p.rate], [-5000, 4_475_000, 89_500]); await assert.rejects(receivePayment(ME, { clientRef: ref(), customerId: c, method: 'CASH_LBP', lbp: 5, rate: 1 }), key('receive.err.rate'))
  }))
  it('two people taking the whole balance at once: one is recorded; a wrong one is voided', inA(async () => {
    const c = await customer('Race'); await invoice(c, [work(3000)]); const both = await Promise.allSettled([pay(c, 3000), pay(c, 3000)]); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1)
    const p = (both.find(r => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value; assert.deepEqual(await diff(async () => { await voidEntry(ME, p.id, 'wrong customer') }), { cash: -3000, receivable: 3000 }); assert.equal((await owedBy(db, c)).owed, 3000); await assert.rejects(voidEntry(ME, p.id, 'again'), key('bills.err.voided'))
    const charge = await db.customerAccountEntry.findFirstOrThrow({ where: { userId: c, type: 'CHARGE' } }); await assert.rejects(voidEntry(ME, charge.id, 'by the side door'), key('bills.err.noPayment'))
  }))
  it('a write-off is a loss, and never more than is owed', inA(async () => {
    const c = await customer('Gone'); await invoice(c, [work(3000)]); await assert.rejects(writeOff(ME, { clientRef: ref(), customerId: c, amount: 3001, reason: 'left' }), key('receive.err.writeOff')); assert.deepEqual(await diff(() => writeOff(ME, { clientRef: ref(), customerId: c, amount: 1000, reason: 'left the country' })), { receivable: -1000, bad_debts: 1000 }); assert.deepEqual(await states(c), { 3000: [1000, 'PART_PAID'] })
  }))
})
describe('credit notes', () => {
  it('goods come back at what they cost, part by part, and the parts add up to the invoice', inA(async () => {
    const c = await customer('Back'), x = await make('C1', 10), i = await invoice(c, [{ ...x, quantity: 3, unitPrice: 1000, vat: true, discountPercent: 3 }]); assert.deepEqual([i.total, i.vatAmount], [2910, 288])
    assert.deepEqual(await diff(() => credit(i.id, [1])), { refunds: 874, tax: 96, receivable: -970, stock: 400, cogs: -400 }); assert.equal(await onHand(x), 8)
    await credit(i.id, [1], { goods: false }); assert.equal(await onHand(x), 8, 'damaged: not back on the shelf'); await assert.rejects(credit(i.id, [2]), key('bills.err.left')); await credit(i.id, [1])
    const notes = await db.creditNote.findMany({ where: { invoiceId: i.id } }); assert.deepEqual([notes.reduce((n, r) => n + r.total, 0), notes.reduce((n, r) => n + r.vatAmount, 0)], [2910, 288]); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 0 }); assert.deepEqual(await states(c), { 2910: [2910, 'PAID'] })
    await assert.rejects(voidInvoice(ME, i.id, 'too late'), key('invoices.err.credited'))
  }))
  it('an amount off, and money back only as far as they paid', inA(async () => {
    const c = await customer('Amount'), i = await invoice(c, [work(11_100, true)]), off = (amount: number, more: object = {}) => createCreditNote(ME, i.id, { clientRef: ref(), reason: 'late delivery', amount, ...more })
    await assert.rejects(off(1110, { payout: 1, method: 'CASH' }), key('credits.err.payout')); await pay(c, 11_100); await assert.rejects(off(1110, { payout: 1111, method: 'CASH' }), key('credits.err.payout'))
    assert.deepEqual(await diff(() => off(1110, { payout: 1110, method: 'CASH' })), { refunds: 1000, tax: 110, cash: -1110 }); assert.deepEqual(await owedBy(db, c), { owed: 0, ahead: 0 }); await assert.rejects(off(10_000), key('credits.err.more')); assert.deepEqual((await states(c))[11_100], [11_100, 'PAID'])
  }))
  it('two at once never take back more than was sold, whatever the code does', inA(async () => {
    const c = await customer('Twice'), x = await make('C2', 5), i = await invoice(c, [{ ...x, quantity: 2, unitPrice: 100 }]), both = await Promise.allSettled([credit(i.id, [2]), credit(i.id, [2])]); assert.equal(both.filter(r => r.status === 'fulfilled').length, 1); assert.equal(await onHand(x), 5)
    await assert.rejects(sql(`INSERT INTO "CreditNote" (id, number, "invoiceId", "userId", currency, total, "vatBps", "vatAmount", reason, "issuedOn") VALUES ('x', 'X', '${i.id}', '${c}', 'USD', 1, 0, 0, 'more', now())`), /more than its invoice/)
  }))
})
describe('the account', () => {
  it('the database refuses deleting anything or changing its money, and a closed month stays closed', inA(async () => {
    const c = await customer('Fixed'), i = await invoice(c, [work(1000)]), p = await pay(c, 500)
    for (const q of [`DELETE FROM "CustomerInvoice" WHERE id = '${i.id}'`, `DELETE FROM "CustomerAccountEntry" WHERE id = '${p.id}'`, `UPDATE "CustomerAccountEntry" SET amount = -1 WHERE id = '${p.id}'`, `UPDATE "CustomerAccountEntry" SET "onDay" = '2020-01-01' WHERE id = '${p.id}'`, `UPDATE "CustomerInvoice" SET total = 1 WHERE id = '${i.id}'`, `UPDATE "CustomerInvoiceLine" SET total = 1 WHERE "invoiceId" = '${i.id}'`]) await assert.rejects(sql(q), q)
    await db.accountingPeriodClose.create({ data: { month: '2026-02', closedById: ME } }); await assert.rejects(invoice(c, [work(5)], { issuedOn: '2026-02-10' }), key('purchases.err.closed')); await assert.rejects(pay(c, 5, { paidOn: '2026-02-10' }), key('purchases.err.closed')); await assert.rejects(sql(`INSERT INTO "CustomerAccountEntry" (id, "userId", type, amount, currency, "onDay") VALUES ('x', '${c}', 'PAYMENT', -5, 'USD', '2026-02-10')`), /closed/)
  }))
  it('the list, the ages and the statement agree', inA(async () => {
    const today = await companyToday(), c = await customer('Ages', { phone: '03 555 666', phoneKey: '9613555666' }); await invoice(c, [work(100)], { issuedOn: addDays(today, -100) }); await invoice(c, [work(200)], { issuedOn: addDays(today, -40) }); await invoice(c, [work(400)], { issuedOn: today, dueOn: addDays(today, 5) }); await pay(c, 150)
    const row = (await owingList(today)).find(r => r.id === c)!; assert.deepEqual([row.owed, row.notDue, row.d30, row.d60, row.d90, row.older, day(row.nextDue!)], [550, 400, 0, 150, 0, 0, addDays(today, -40)])
    const s = await customerStatement(c, new Date(`${addDays(today, -50)}T00:00:00Z`), new Date(`${today}T00:00:00Z`)); assert.deepEqual([s.opening, s.charged, s.paid, s.closing], [100, 600, 150, 550]); assert.equal((await invoiceList({ q: 'ages', customerId: '', view: 'overdue', today, page: 1, size: 10 })).total, 1)
    const [found] = await findCustomers('03 555'); assert.deepEqual([found.id, found.owed], [c, 550])
    // Everything everyone owes is what the books say.
    const all = await owingList(today), { receivable } = await books(); assert.equal(all.reduce((n, r) => n + r.owed - r.ahead, 0), receivable); assert.equal((await leftOut()).tooLarge, 0)
    const entries = await db.journalEntry.findMany({ where: { OR: [{ documentKey: { startsWith: 'inv:' } }, { documentKey: { startsWith: 'cn:' } }, { documentKey: { startsWith: 'cust:' } }] } }); assert.ok(entries.length > 10); assert.equal((await recordLinks(entries.map(e => e.documentKey))).size, new Set(entries.map(e => e.documentKey)).size)
  }))
  it('fills in what a customer pays', inA(async () => {
    const x = await make('P9', 0, { packs: [{ name: 'Box', size: 12, price: null }], taxable: false }), list = await db.priceList.create({ data: { name: 'Tenth off', discountBps: 1000 } }), c = await customer('Listed', { priceListId: list.id })
    assert.deepEqual(await linePrices(c, [x, { productId: 'gone', variantId: null }]), [{ ...x, taxable: false, packs: [{ name: 'Box', size: 12 }], prices: [{ size: null, price: 999 }, { size: 12, price: 11_988 }] }]); assert.equal((await linePrices('', [x]))[0].prices[0].price, 1110)
  }))
})
describe('another company', () => {
  it('sees and reaches nothing of it', async () => {
    let c = '', i = '', p = '', x = ''
    await runAsCompany(world.a, async () => { c = await customer('Mine'); const u = await make('MINE', 5); x = u.productId; i = (await invoice(c, [{ ...u, quantity: 1, unitPrice: 100 }])).id; p = (await pay(c, 50)).id })
    await runAsCompany(world.b, async () => {
      const today = await companyToday(); assert.deepEqual(await owingList(today), []); assert.equal((await invoiceList({ q: '', customerId: '', view: 'all', today, page: 1, size: 10 })).total, 0); assert.equal(await invoicePage(i), null); assert.deepEqual(await findCustomers('Mine'), []); assert.deepEqual(await linePrices(c, [{ productId: x, variantId: null }]), []); assert.equal((await customerStatement(c, new Date(0), new Date())).lines.length, 0)
      await assert.rejects(voidInvoice(ME, i, 'mine now'), key('invoices.err.gone')); await assert.rejects(createCreditNote(ME, i, { clientRef: ref(), reason: 'mine now', amount: 1 }), key('invoices.err.gone')); await assert.rejects(voidEntry(ME, p, 'mine now'), key('bills.err.noPayment'))
      await assert.rejects(pay(c, 1, { ahead: true }), key('customers.err.gone')); await assert.rejects(writeOff(ME, { clientRef: ref(), customerId: c, amount: 1, reason: 'mine now' }), key('customers.err.gone')); await assert.rejects(saveTerms(ME, c, { days: 1, limit: 0 }), key('customers.err.gone')); await assert.rejects(createInvoice(ME, { clientRef: ref(), customerId: c, lines: [work(5)], total: 5 }), key('customers.err.gone'))
    })
    await runAsCompany(world.a, async () => { assert.equal((await owedBy(db, c)).owed, 50) })
  })
})
