import assert from 'node:assert/strict'

// Buying by the box, as the owner of company A after the freight checks.
type Kit = { BASE: string; page: any; product: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void> }
export async function packChecks({ BASE, page, product, check, shot }: Kit): Promise<{ packOrder: string; packBill: string }> {
  const press = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  let packOrder = '', packBill = ''
  await check('a product gets a box, is bought by the box, and comes in with a bottle loose', async () => {
    await page.goto(BASE + product); await page.getByRole('tab', { name: 'Packs and barcodes' }).click(); await page.getByRole('button', { name: 'Add a pack' }).click(); await page.getByLabel('Pack 1', { exact: true }).fill('Box'); await page.getByLabel('Pieces in pack 1').fill('12'); await shot('47-packs'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    await page.reload(); assert.equal(await page.getByLabel('Pieces in pack 1').inputValue(), '12')
    await page.goto(`${BASE}/admin/purchase-orders/new`); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await page.getByLabel(/^Bought by: /).selectOption({ label: 'Box of 12' }); await page.getByLabel(/^Quantity: /).fill('3'); await page.getByLabel(/^Cost each: /).fill('10')
    await page.getByText('36 pieces').waitFor(); await page.locator('.totals').getByText('$33.30').waitFor(); await shot('48-order-boxes'); await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForURL(/purchase-orders\/(?!new)[\w-]+$/); packOrder = new URL(page.url()).pathname
    await page.reload(); assert.equal(await page.getByLabel(/^Quantity: /).inputValue(), '3'); assert.equal(await page.getByLabel(/^Cost each: /).inputValue(), '10.00'); await page.getByRole('button', { name: 'Place the order' }).click(); await press('Place the order')
    const chat = new URL(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')); assert.match(chat.searchParams.get('text')!, /- 3 \u00d7 Box \(12\) Koura olive oil/)
    assert.equal(await page.getByLabel(/^Arrived now: /).inputValue(), '3'); await page.getByLabel(/^Arrived now: /).fill('2'); await page.getByLabel(/^Loose pieces: /).fill('1'); await shot('49-receive-boxes'); await page.getByRole('button', { name: 'Receive', exact: true }).click(); await page.getByRole('dialog').getByText('25 pieces worth $20.83').waitFor(); await press('Receive')
    await page.getByText('Goods $20.83, VAT $2.29, total $23.12.').waitFor(); await page.getByText('2 \u00d7 Box (12) + 1').first().waitFor(); await shot('50-order-received')
    await page.locator('.record-main').getByRole('link', { name: /^BILL-/ }).click(); await page.getByRole('heading', { name: /^Bill BILL-/ }).waitFor(); await page.getByText('2 \u00d7 Box (12) + 1').waitFor(); packBill = new URL(page.url()).pathname
    await page.getByRole('button', { name: 'Return goods' }).click(); await page.getByLabel(/^Going back: /).fill('25'); await page.getByRole('dialog').getByText('Goods $20.83, VAT $2.29, total $23.12.').waitFor(); await press('Cancel')
    await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').waitFor(); await page.goto(`${BASE}/admin/stock-value`); await page.getByText('The books say the same.').waitFor()
  })
  return { packOrder, packBill }
}
