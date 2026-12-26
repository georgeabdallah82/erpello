import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ACCOUNT_KEYS, ENTRY_SOURCES, delta, deliveryPosting, entryDate, isBalanced, net, stockPosting, trialBalance, type Line } from '@/lib/accounting'
import { dayIn } from '@/lib/accounting-sync'
import { hasMessage } from '@/lib/i18n'
import { jobPass, validJobPass } from '@/lib/job-pass'

const shape = (lines: Line[]) => Object.fromEntries(net(lines))
describe('what each record posts', () => {
  const doc = { documentKey: 'k', date: '2026-12-01', memo: 'm' }
  it('stock found or lost against gains and losses; what was there at the start is the owner’s', () => {
    assert.deepEqual(shape(stockPosting({ ...doc, source: 'stock_take', value: 700 }).lines), { stock: 700, stock_adjustments: -700 })
    assert.deepEqual(shape(stockPosting({ ...doc, source: 'stock_change', value: -300 }).lines), { stock_adjustments: 300, stock: -300 })
    assert.deepEqual(shape(stockPosting({ ...doc, source: 'opening_stock', value: 9000 }).lines), { stock: 9000, equity: -9000 })
    assert.deepEqual(stockPosting({ ...doc, source: 'stock_take', value: 0 }).lines, [])
  })
  it('a delivery: goods on the shelf, VAT to reclaim, all of it owed to the supplier', () => {
    const r = { id: 'r', number: 'GR-00001', date: '2026-12-01', supplier: 'Bekaa' }
    assert.deepEqual(shape(deliveryPosting({ ...r, goods: 1000, vat: 110 }).lines), { stock: 1000, vat_input: 110, payable: -1110 })
    assert.deepEqual(shape(deliveryPosting({ ...r, goods: 1000, vat: 0 }).lines), { stock: 1000, payable: -1000 }); assert.deepEqual(deliveryPosting({ ...r, goods: 0, vat: 0 }).lines, [])
    for (const [goods, vat] of [[1, 0], [333, 37], [2_000_000_000, 11]]) assert.ok(isBalanced(deliveryPosting({ ...r, goods, vat }).lines))
  })
})
describe('posting only the difference', () => {
  const sale: Line[] = [{ account: 'cash', debit: 1000 }, { account: 'sales', credit: 900 }, { account: 'tax', credit: 100 }]
  it('nothing posted yet: all of it; all posted: nothing', () => {
    assert.deepEqual(shape(delta(sale, new Map())), shape(sale)); assert.deepEqual(delta(sale, net(sale)), [])
  })
  it('a changed record posts the change; one that is void reverses what it posted', () => {
    const changed = delta([{ account: 'cash', debit: 1200 }, { account: 'sales', credit: 1100 }, { account: 'tax', credit: 100 }], net(sale))
    assert.deepEqual(shape(changed), { cash: 200, sales: -200 }); assert.ok(isBalanced(changed))
    const undone = delta([], net(sale)); assert.deepEqual(shape(undone), { cash: -1000, sales: 900, tax: 100 }); assert.ok(isBalanced(undone))
  })
  it('an entry for a closed month is dated today, and keeps the day it belongs to', () => {
    assert.deepEqual(entryDate('2026-11-30', new Set(['2026-11']), '2026-12-26'), { date: '2026-12-26', lateFrom: '2026-11-30' }); assert.deepEqual(entryDate('2026-12-01', new Set(['2026-11']), '2026-12-26'), { date: '2026-12-01', lateFrom: null })
  })
  it('a day is the company’s own: one in the morning in Beirut is not yesterday', () => {
    const at = new Date('2026-11-30T23:00:00Z'); assert.equal(dayIn(at, 'Asia/Beirut'), '2026-12-01'); assert.equal(dayIn(at, 'UTC'), '2026-11-30')
  })
})
describe('reading the books', () => {
  it('each account on one side, and the sides equal', () => {
    const a = (id: string, debit: number, credit: number) => ({ id, code: id, name: id, type: 'ASSET' as const, systemKey: null, debit, credit }), t = trialBalance([a('1', 500, 200), a('2', 0, 400), a('3', 100, 0)])
    assert.deepEqual(t.rows.map(r => [r.debit, r.credit]), [[300, 0], [0, 400], [100, 0]]); assert.equal(t.debit, 400); assert.equal(t.credit, 400)
  })
  it('every account and every source has its words', () => { for (const key of [...ACCOUNT_KEYS.map(k => `account.${k}`), ...ENTRY_SOURCES.map(s => `entries.source.${s}`)]) assert.ok(hasMessage(key), key) })
})
describe('the night job’s pass', () => {
  const secret = 'a-secret-of-more-than-32-characters-00', now = 1_800_000_000_000
  it('opens for a few minutes, for its own job, with the right secret, unchanged', async () => {
    const pass = await jobPass(secret, 'daily', now); assert.ok(await validJobPass(secret, 'daily', pass, now + 60_000))
    for (const [s, job, p, at] of [[secret, 'daily', pass, now + 6 * 60_000], [secret, 'other', pass, now], [`${secret}1`, 'daily', pass, now], [secret, 'daily', pass.replace(/.$/, c => c === '0' ? '1' : '0'), now], [secret, 'daily', pass.replace('1800', '1801'), now + 1_000_000_000], [secret, 'daily', '', now], [secret, 'daily', null, now]] as const) assert.equal(await validJobPass(s, job, p, at), false)
    for (const weak of [undefined, '', 'short']) { await assert.rejects(jobPass(weak, 'daily')); await assert.rejects(validJobPass(weak, 'daily', pass, now)) }
  })
})
