import assert from 'node:assert/strict'

// Average cost and stock value, as the owner of company A after the bills checks: OIL-1 has a cost from its delivery at $7.50.
type Kit = { BASE: string; page: any; product: string; order: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const VALUE_PAGES = ['/admin/stock-value', '/admin/stock-value?view=changes']
export async function valueChecks({ BASE, page, product, order, check, shot, sql }: Kit) {
  const value = async () => (await sql(`SELECT COALESCE(sum(i.quantity * COALESCE(v."costPrice", p."costPrice")), 0)::int AS n FROM "InventoryItem" i JOIN "Product" p ON p.id = i."productId" LEFT JOIN "ProductVariant" v ON v.id = i."variantId"`))[0].n as number
  const booked = async () => (await sql(`SELECT sum(l.debit - l.credit)::int AS n FROM "JournalLine" l JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE a."systemKey" = 'stock'`))[0].n as number
  const money = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, card = (name: string) => page.locator('.stats .card').filter({ hasText: name }).locator('strong').textContent()
  const update = async () => { await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').waitFor() }
  await check('the stock value page and the books say the same, and a cost leads to the delivery that made it', async () => {
    await update(); await page.goto(`${BASE}/admin/stock`); await page.getByRole('link', { name: 'Stock value' }).click(); await page.getByRole('heading', { name: 'Stock value' }).waitFor(); const worth = await value(); assert.ok(worth > 0); assert.equal(await card('Value at cost'), money(worth)); assert.equal(await card('In the books'), money(worth)); assert.equal(await booked(), worth); await page.getByText('The books say the same.').waitFor(); await shot('39-stock-value')
    await page.getByRole('row').filter({ hasText: 'OIL-1' }).getByRole('link', { name: /^\$/ }).click(); await page.getByRole('row').filter({ hasText: 'Delivery' }).filter({ hasText: '8 arrived at $7.50 each' }).waitFor(); await shot('40-cost-changes')
    await page.getByRole('link', { name: /^GR-/ }).first().click(); await page.waitForURL(BASE + order)
  })
  await check('a cost typed for one size changes what the stock is worth, and the books follow', async () => {
    const before = await value(), [{ n }] = await sql(`SELECT sum(i.quantity)::int AS n FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" WHERE v.sku = 'OIL-1'`), [{ cost }] = await sql(`SELECT "costPrice" AS cost FROM "ProductVariant" WHERE sku = 'OIL-1'`)
    await page.goto(BASE + product); const box = page.getByLabel('500 ml: Cost', { exact: true }); assert.equal(await box.inputValue(), (cost / 100).toFixed(2)); await page.getByRole('tab', { name: 'Sizes and colours' }).click(); await box.fill('8.25'); await shot('41-size-cost'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    const after = before + n * (825 - cost); assert.equal(await value(), after); await page.goto(`${BASE}/admin/stock-value`); assert.equal(await card('Value at cost'), money(after)); await page.getByText('The books are updated every night').waitFor(); await update(); assert.equal(await booked(), after)
  })
  await check('the list is searched and downloaded as an Excel file', async () => {
    await page.goto(`${BASE}/admin/stock-value`); await page.getByLabel('Search', { exact: true }).fill('OIL-1'); await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.waitForURL(/q=OIL-1/); assert.equal(await page.locator('table').last().locator('tbody tr').count(), 1)
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export to Excel' }).click()]); assert.match(file.suggestedFilename(), /^stock-value-\d{4}-\d\d-\d\d\.xlsx$/)
  })
}
