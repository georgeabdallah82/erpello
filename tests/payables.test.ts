import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { billPosting, isBalanced, net, supplierPaymentPosting, supplierReturnPosting, type Posting } from '@/lib/accounting'
import { addDays, daysLate, returnVat, statement, type StatementRow } from '@/lib/payables'

const row = (kind: 'BILL' | 'PAYMENT', number: string, day: string, amount: number, voided = false): StatementRow => ({ kind, id: number, number, day, createdAt: new Date(day), amount, method: null, reference: null, billId: null, voidReason: null, voided })
describe('supplier bills, the arithmetic', () => {
  it('the due date is the bill date plus the days to pay; a bill due today is not late', () => {
    assert.equal(addDays('2026-12-24', 30), '2027-01-23'); assert.equal(addDays('2026-12-24', 0), '2026-12-24'); assert.equal(addDays('2028-02-28', 1), '2028-02-29')
    assert.equal(daysLate('2026-12-24', '2026-12-24'), 0); assert.equal(daysLate('2026-12-23', '2026-12-24'), 1); assert.equal(daysLate('2026-11-10', '2026-12-20'), 40); assert.equal(daysLate('2027-01-01', '2026-12-24'), 0)
  })
  it('a statement runs from what was owed before; voided lines change nothing; below zero is paid ahead', () => {
    const s = statement(2000, [row('PAYMENT', 'P', '2026-11-10', 2500), row('BILL', 'C', '2026-11-06', 999, true), row('BILL', 'B', '2026-11-05', 2000)])
    assert.deepEqual(s.lines.map(l => [l.number, l.balance]), [['B', 4000], ['C', 4000], ['P', 1500]]); assert.deepEqual([s.opening, s.billed, s.paid, s.closing], [2000, 2000, 2500, 1500])
    assert.equal(statement(0, [row('PAYMENT', 'P', '2026-11-02', 700)]).closing, -700)
  })
  it('the VAT share follows the goods and never goes past what is left of the bill’s VAT', () => {
    // 10 x 5.00 + 11% = 55.50
    const vat = (vatReturned: number, goods: number, billVat = 550) => returnVat({ billTotal: 5000 + billVat, billVat, vatReturned, goods })
    assert.deepEqual([vat(0, 2000), vat(440, 2000), vat(550, 1000), vat(0, 500, 0), vat(0, 0)], [220, 110, 0, 0, 0])
  })
})
describe('what bills, payments and returns post', () => {
  const own = { id: 'x', number: 'N', supplier: 'Acme', date: '2026-12-26' }, amounts = (p: Posting) => { assert.ok(isBalanced(p.lines)); return Object.fromEntries(net(p.lines)) }
  it('a bill is a cost, VAT to reclaim and owed; a payment comes out of the till or the bank; voided ones post nothing', () => {
    assert.deepEqual(amounts(billPosting({ ...own, total: 2220, vat: 220, voided: false })), { supplier_costs: 2000, vat_input: 220, payable: -2220 }); assert.deepEqual(billPosting({ ...own, total: 2220, vat: 220, voided: true }).lines, [])
    for (const [method, account] of [['CASH', 'cash'], ['BANK_TRANSFER', 'bank'], ['CARD', 'bank'], ['CHEQUE', 'bank'], ['OTHER', 'bank']]) assert.deepEqual(amounts(supplierPaymentPosting({ ...own, amount: 500, method, voided: false })), { payable: 500, [account]: -500 })
    for (const p of [{ method: 'CASH', voided: true }, { method: 'RETURN', voided: false }]) assert.deepEqual(supplierPaymentPosting({ ...own, amount: 500, ...p }).lines, [])
  })
  it('a return: credit, money back, or some of both; off the shelf at what the stock costs, or off the costs', () => {
    const back = (refund: number, refundMethod: string | null, stock: number | null, vat = 220) => amounts(supplierReturnPosting({ ...own, total: 2220, vat, refund, refundMethod, stock }))
    assert.deepEqual(back(0, null, 2000), { payable: 2220, stock: -2000, vat_input: -220 }); assert.deepEqual(back(2220, 'BANK_TRANSFER', 2000), { bank: 2220, stock: -2000, vat_input: -220 })
    assert.deepEqual(back(1000, 'CASH', null, 0), { payable: 1220, cash: 1000, supplier_costs: -2220 })
    // Dearer or cheaper on the shelf than this supplier charged, or with no cost at all.
    assert.deepEqual(back(0, null, 2300), { payable: 2220, stock: -2300, stock_adjustments: 300, vat_input: -220 }); assert.deepEqual(back(0, null, 1500), { payable: 2220, stock: -1500, stock_adjustments: -500, vat_input: -220 }); assert.deepEqual(back(0, null, 0), { payable: 2220, stock_adjustments: -2000, vat_input: -220 })
  })
})
