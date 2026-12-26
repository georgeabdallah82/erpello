import assert from 'node:assert/strict'

// Freight and customs, as the owner of company A after the stock value checks. 8 pieces of OIL-1 came with the order, from Bekaa Mills.
type Kit = { BASE: string; page: any; order: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export async function landedChecks({ BASE, page, order, check, shot, sql }: Kit): Promise<{ landedNew: string; landedBill: string }> {
  // What the goods of the first delivery are worth now: pieces x cost.
  const worth = async () => (await sql(`SELECT COALESCE(sum(i.quantity * COALESCE(v."costPrice", p."costPrice")), 0)::int AS n FROM "InventoryItem" i JOIN "Product" p ON p.id = i."productId" LEFT JOIN "ProductVariant" v ON v.id = i."variantId"`))[0].n as number
  let landedNew = '', landedBill = ''
  await check('a freight bill is added to a delivery, and its goods cost more', async () => {
    const before = await worth(); await page.goto(BASE + order); await page.getByRole('link', { name: 'Add freight or customs' }).first().click(); await page.getByRole('heading', { name: 'Add freight or customs' }).waitFor(); landedNew = page.url().replace(BASE, '')
    assert.equal(await page.locator('td input[type=checkbox]:checked').count(), 1, 'the delivery it came from is chosen'); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByLabel('Description 1').fill('Sea freight'); await page.getByLabel('Price each 1').fill('20')
    await page.getByRole('row').filter({ has: page.locator('input:checked') }).getByText('$20.00', { exact: true }).waitFor(); await shot('42-freight-new'); await page.getByRole('button', { name: 'Save the bill' }).click()
    await page.getByRole('heading', { name: 'Added to the cost of these goods' }).waitFor(); landedBill = new URL(page.url()).pathname; await shot('43-freight-bill'); assert.equal(await page.getByRole('button', { name: 'Return goods' }).count(), 0)
    const added = await worth() - before; assert.ok(added > 0 && added <= 2000, `${added} went into the stock`); await page.getByText(`$${(added / 100).toFixed(2)}`, { exact: true }).first().waitFor()
    await page.goto(BASE + order); const title = page.getByText('Freight and customs', { exact: true }); await title.waitFor(); await title.scrollIntoViewIfNeeded(); await shot('44-freight-order')
    await page.goto(`${BASE}/admin/stock-value?view=changes`); await page.getByRole('row').filter({ hasText: 'Freight and customs' }).first().getByRole('link', { name: /^BILL-/ }).click(); await page.waitForURL(BASE + landedBill)
    await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').waitFor(); await page.goto(`${BASE}/admin/stock-value`); await page.getByText('The books say the same.').waitFor()
  })
  return { landedNew, landedBill }
}
