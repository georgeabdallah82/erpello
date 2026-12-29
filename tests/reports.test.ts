import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { daysIn, periodOf, rangeBefore } from '@/lib/date-range'
import { messagesFor, translator } from '@/lib/i18n'
import { visibleMenu } from '@/lib/menu'
import { changeOf, daysLeft, marginOf, reportSheet, type Report } from '@/lib/report'
import { lastMonths } from '@/lib/reports/owed'
import { readSalesFilter, salesLink } from '@/lib/reports/sales'

const t = translator(messagesFor('en')), r = (from: string, to: string) => ({ from, to })
describe('the days a report is about', () => {
  it('are compared with the same days of the month before, or as many just before', () => {
    assert.deepEqual(rangeBefore(r('2026-12-01', '2026-12-29'), 'before'), r('2026-11-01', '2026-11-29')); assert.deepEqual(rangeBefore(r('2026-12-01', '2026-12-31'), 'before'), r('2026-11-01', '2026-11-30'), 'a whole month with a whole month'); assert.deepEqual(rangeBefore(r('2027-03-01', '2027-03-30'), 'before'), r('2027-02-01', '2027-02-28'))
    assert.deepEqual(rangeBefore(r('2026-10-01', '2026-12-31'), 'before'), r('2026-07-01', '2026-09-30')); assert.deepEqual(rangeBefore(r('2026-12-10', '2026-12-16'), 'before'), r('2026-12-03', '2026-12-09')); assert.deepEqual(rangeBefore(r('2028-02-01', '2028-02-29'), 'year'), r('2027-02-01', '2027-02-28')); assert.deepEqual(rangeBefore(r('2026-12-10', '2026-12-16'), 'year'), r('2025-12-10', '2025-12-16'))
  })
  it('are offered at a press', () => {
    assert.deepEqual(periodOf('last', '2027-01-15'), r('2026-12-01', '2026-12-31')); assert.deepEqual(periodOf('week', '2027-01-03'), r('2026-12-28', '2027-01-03')); assert.deepEqual(periodOf('lastYear', '2027-01-15'), r('2026-01-01', '2026-12-31')); assert.equal(daysIn(r('2026-12-28', '2027-01-03')), 7); assert.deepEqual(lastMonths('2027-02-10', 3), ['2026-12', '2027-01', '2027-02'])
  })
})
describe('a report', () => {
  it('never divides by nothing', () => { assert.equal(marginOf(0, 100), null); assert.equal(marginOf(300, 100), 66.7); assert.equal(marginOf(100, 150), -50); assert.equal(changeOf(100, 0), null); assert.equal(changeOf(50, 200), -75); assert.equal(daysLeft(10, 0, 30), null); assert.equal(daysLeft(10, 5, 30), 60); assert.equal(daysLeft(-2, 5, 30), 0) })
  it('goes to Excel as numbers, with codes as text and kilos named', () => {
    const report: Report = { columns: [{ label: 'SKU', kind: 'code' }, { label: 'Quantity', kind: 'qty' }, { label: 'Net', kind: 'money' }], rows: [[{ v: '=1+1' }, { v: 1500, measure: 'KG' }, { v: 1250 }], [{ v: '007' }, { v: 3, measure: 'PIECE' }, { v: null }]], total: null, count: 2, page: 1, pages: 1, notes: [] }
    const s = reportSheet('X', report, t); assert.deepEqual(s.rows, [['SKU', 'Quantity', 'Net', 'Counted in'], ['=1+1', 1.5, 12.5, 'kg'], ['007', 3, null, null]]); assert.deepEqual(s.textColumns, [0])
  })
  it('keeps what was chosen in its address', () => { const f = readSalesFilter({ by: 'customer', from: '2026-12-01', to: '2026-12-31', category: 'c1', compare: 'year', other: 'x' }, '2026-12-31'); assert.equal(salesLink(f), '/admin/reports/sales?from=2026-12-01&to=2026-12-31&by=customer&compare=year&category=c1'); assert.deepEqual(readSalesFilter(Object.fromEntries(new URLSearchParams(salesLink(f).split('?')[1])), '2027-01-01'), f) })
  it('about money owed or cost is in the menu only of who may see that too', () => { const hrefs = (...p: string[]) => visibleMenu(x => p.includes(x)).flatMap(a => a.groups.flatMap(g => g.items.map(i => i.href))).filter(h => h.startsWith('/admin/reports')); assert.deepEqual(hrefs('reports.view'), ['/admin/reports', '/admin/reports/sales', '/admin/reports/customers', '/admin/reports/prices']); assert.equal(hrefs('reports.view', 'receivables.view', 'stockValue.view').length, 6); assert.deepEqual(hrefs('receivables.view'), []) })
})
