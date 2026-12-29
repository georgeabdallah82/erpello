import assert from 'node:assert/strict'

// Cheese by the kilo, as the owner of company A after the boxes.
type Kit = { BASE: string; page: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void> }
export async function measureChecks({ BASE, page, check, shot }: Kit): Promise<{ kiloProduct: string; kiloOrder: string; kiloStock: string }> {
  const press = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  let kiloProduct = '', kiloOrder = '', kiloStock = ''
  await check('cheese is bought, received, counted and valued by the kilo', async () => {
    await page.goto(`${BASE}/admin/products/new`); await page.getByLabel('Name', { exact: true }).fill('Halloumi, loose'); await page.getByLabel('SKU', { exact: true }).fill('CHEESE-1'); await page.getByLabel('Counted in', { exact: true }).selectOption({ label: 'Kilograms' }); await page.getByLabel('Price', { exact: true }).fill('9.99')
    await page.getByLabel(/^Give a barcode/).first().uncheck(); await page.getByRole('tab', { name: 'Packs and barcodes' }).click(); await page.getByRole('button', { name: 'Add a pack' }).click(); await page.getByLabel('Pack 1', { exact: true }).fill('Bucket'); await page.getByLabel('What pack 1 holds (kg)').fill('2.5'); await shot('51-by-the-kilo'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.waitForURL(/products\/(?!new)[\w-]+$/); kiloProduct = new URL(page.url()).pathname
    await page.reload(); assert.equal(await page.getByLabel('What pack 1 holds (kg)').inputValue(), '2.5')
    await page.goto(`${BASE}/admin/purchase-orders/new`); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByLabel('Find an item').fill('CHEESE-1'); await page.keyboard.press('Enter'); const many = page.getByLabel(/^Quantity: /); await many.waitFor(); assert.equal(await many.inputValue(), '1')
    await page.getByLabel(/^Bought by: /).selectOption({ label: 'Bucket of 2.5 kg' }); assert.equal(await many.inputValue(), '1'); await page.getByText('2.5 kg', { exact: true }).waitFor(); await page.getByLabel(/^Bought by: /).selectOption({ label: 'kg' }); await many.fill('12.345'); await page.getByLabel(/^Cost each: /).fill('6.50')
    await page.getByText('$80.24').first().waitFor(); await shot('52-order-kilos'); await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForURL(/purchase-orders\/(?!new)[\w-]+$/); kiloOrder = new URL(page.url()).pathname; await page.reload(); assert.equal(await page.getByLabel(/^Quantity: /).inputValue(), '12.345')
    await page.getByRole('button', { name: 'Place the order' }).click(); await press('Place the order'); // In the supplier’s own language: Arabic.
    const chat = new URL(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')); assert.match(chat.searchParams.get('text')!, /- 12\.345\u00a0\u0643\u063a Halloumi, loose/)
    await page.getByLabel(/^Arrived now: /).fill('10.1'); await page.getByRole('button', { name: 'Receive', exact: true }).click(); await page.getByRole('dialog').getByText('10.1 kg worth $65.65').waitFor(); await press('Receive'); await page.getByText('10.1 kg').first().waitFor(); await shot('53-kilos-received')
    await page.goto(BASE + kiloProduct); assert.equal(await page.getByLabel('Counted in', { exact: true }).isDisabled(), true); kiloStock = kiloProduct.replace('products', 'stock'); await page.goto(BASE + kiloStock)
    const row = page.getByRole('row').filter({ hasText: '10.1 kg' }).first(); await row.getByRole('button', { name: /^Change/ }).click(); await page.getByRole('dialog').getByText('On hand now: 10.1 kg.').waitFor(); await page.getByLabel('How many there are').fill('9.85'); await page.getByLabel('Why').fill('Dried out a little'); await shot('54-count-kilos'); await press('Save')
    await page.getByText('-0.25 kg').waitFor(); await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').waitFor(); await page.goto(`${BASE}/admin/stock-value`); await page.getByText('The books say the same.').waitFor(); await page.getByText('9.85 kg').first().waitFor(); await shot('55-value-kilos')
  })
  return { kiloProduct, kiloOrder, kiloStock }
}
