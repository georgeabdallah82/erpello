import assert from 'node:assert/strict'
import { readXlsx } from '@/lib/xlsx'

// The reports, on everything company A sold in the parts before this one.
export const REPORT_PAGES = ['/admin/reports', '/admin/reports/sales', '/admin/reports/sales?by=product&compare=before', '/admin/reports/sales?by=document', '/admin/reports/customers', '/admin/reports/owed', '/admin/reports/owed?view=invoice', '/admin/reports/owed?view=loose', '/admin/reports/stock', '/admin/reports/stock?by=category', '/admin/reports/prices', '/admin/reports/prices?view=changes']
type Kit = { BASE: string; page: any; browser: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shotOf: (page: any, name: string) => Promise<void> }
export async function reportChecks({ BASE, page: first, browser, check, shotOf }: Kit) {
  const context = await browser.newContext({ storageState: await first.context().storageState(), viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'en-GB' }), page = await context.newPage(); context.setDefaultTimeout(8000)
  const shot = (name: string) => shotOf(page, name), main = page.locator('main'), foot = page.locator('tfoot'), stat = async (label: string) => (await main.locator('.stats .card').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) }).locator('strong').textContent()).trim(), all = 'from=2020-01-01&to=2099-12-31'
  try {
    await check('the reports are listed by name, and sales by any way add up to the same', async () => {
      await page.goto(`${BASE}/admin/reports`); await shot('130-reports'); await page.getByRole('link', { name: 'Sales by customer', exact: true }).click(); await page.waitForURL(/by=customer/); await page.goto(`${BASE}/admin/reports/sales?${all}&by=customer`); const net = await stat('Net sales'); assert.match(net, /^\$[\d,]+\.\d\d$/); await shot('131-sales-customer')
      for (const by of ['month', 'product', 'category', 'branch', 'seller', 'list', 'town', 'document']) { await page.goto(`${BASE}/admin/reports/sales?${all}&by=${by}`); assert.equal(await stat('Net sales'), net, by); assert.ok((await foot.textContent()).includes(net), by) }
      await shot('132-sales-documents')
    })
    await check('pressing a row shows what is behind it, and taking the choice off goes back', async () => {
      await page.goto(`${BASE}/admin/reports/sales?${all}&by=product`); const whole = await stat('Net sales'), row = page.locator('tbody tr').first(), name = (await row.locator('a').first().textContent()).trim(), its = (await row.locator('td').nth(5).textContent()).trim(); await shot('133-sales-product')
      await row.locator('a').first().click(); await page.waitForURL(/product=/); await main.locator('.chips').getByText(name).waitFor(); assert.equal(await stat('Net sales'), its); await shot('134-sales-kept'); await page.getByRole('link', { name: `Stop showing only ${name}` }).click(); await page.waitForURL((u: URL) => !u.search.includes('product=')); assert.equal(await stat('Net sales'), whole)
      await page.getByLabel('Compare with').selectOption({ label: 'The period before' }); await page.getByText('Compared with', { exact: false }).waitFor(); await page.getByRole('link', { name: 'This year' }).click(); await page.locator('.periods [aria-current]', { hasText: 'This year' }).waitFor(); await shot('135-sales-compare')
    })
    await check('a report downloads as the same figures', async () => {
      await page.goto(`${BASE}/admin/reports/sales?${all}&by=product`); const net = await stat('Net sales'), res = await page.request.get(`${BASE}/api/admin/reports/sales?${all}&by=product`); assert.equal(res.status(), 200); assert.match(res.headers()['cache-control'], /no-store/)
      const cells = (await readXlsx(new Uint8Array(await res.body()))).map(r => r.cells), at = cells[0].indexOf('Net sales'); assert.ok(at > 0, JSON.stringify(cells[0])); assert.equal(Number(cells.at(-1)![at]).toFixed(2), net.replace(/[$,]/g, '')); assert.equal((await page.request.get(`${BASE}/api/admin/reports/nothing`)).status(), 404)
    })
    await check('who owes, the customers, the stock and the prices have their reports', async () => {
      await page.goto(`${BASE}/admin/receivables`); const owed = await stat('Owed to us'); for (const [view, name] of [['month', '136-owed-month'], ['invoice', '137-owed-invoice']]) { await page.goto(`${BASE}/admin/reports/owed?view=${view}`); assert.ok((await foot.textContent()).includes(owed), `${view}: ${owed}`); await shot(name) }
      await page.goto(`${BASE}/admin/reports/customers?${all}`); await foot.waitFor(); await shot('138-customers-report'); await page.goto(`${BASE}/admin/reports/stock`); await page.getByRole('columnheader', { name: 'Days left' }).waitFor(); await shot('139-stock-report'); await page.getByRole('link', { name: 'By category' }).click(); await page.getByRole('columnheader', { name: 'Items' }).waitFor()
      await page.goto(`${BASE}/admin/reports/prices`); await page.getByRole('columnheader', { name: 'Normal price' }).waitFor(); await shot('140-prices-report'); await page.getByRole('link', { name: 'Changes', exact: true }).click(); await page.getByText('Kept from the day', { exact: false }).or(page.getByText('No price has changed yet.')).first().waitFor(); await shot('141-price-changes')
    })
  } finally { await context.close() }
}
