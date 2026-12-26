import assert from 'node:assert/strict'
import { buildXlsx } from '@/lib/xlsx'

// What Bekaa Mills asks for the oil, and an order that starts with it. As the owner of company A, after the barcodes.
type Kit = { BASE: string; page: any; product: string; supplier: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void> }
export async function priceChecks({ BASE, page, product, supplier, check, shot }: Kit): Promise<{ supplierPrices: string }> {
  const supplierPrices = `/admin/suppliers/${supplier}`, press = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click(), status = (text: string) => page.getByRole('status').filter({ hasText: text }).waitFor()
  await check('a supplier gets a type and prices, by hand and from a file, and an order starts with them', async () => {
    await page.goto(`${BASE}/admin/suppliers`); await page.getByRole('button', { name: 'Edit: Bekaa Mills' }).click(); await page.getByRole('dialog').getByLabel('Type', { exact: true }).fill('Mill'); await press('Save'); await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByLabel('Type', { exact: true }).selectOption('Mill'); await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.waitForURL(/type=Mill/); await page.getByRole('link', { name: 'Prices: Bekaa Mills' }).click(); await page.getByRole('heading', { name: 'Supplier prices' }).waitFor()
    await page.getByRole('button', { name: 'Add a price' }).click(); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await page.getByLabel('Bought by').selectOption({ label: 'Box of 12' }); await page.getByLabel('Their price').fill('11.40'); await page.getByLabel(/^Their code/).fill('BM-77'); await shot('59-add-price'); await press('Save')
    await page.getByRole('row').filter({ hasText: 'BM-77' }).getByText('$0.95').waitFor()
    const upload = async (...rows: (string | number)[][]) => page.getByLabel('Upload the list').setInputFiles({ name: 'mills.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await buildXlsx([{ name: 'x', rows: [['Their code', 'SKU', 'Their price'], ...rows] }])) })
    await upload(['BM-77', '', 12], ['', 'NOPE', 3]); await page.getByText('No item has the code NOPE.').waitFor(); await page.getByText('$11.40').waitFor()
    await upload(['BM-77', '', 12], ['BM-1', 'OIL-1', 7.25]); await status('Prices from the file: 1 new, 1 changed, 0 the same.'); await page.getByRole('row').filter({ hasText: 'BM-1' }).getByText('$7.25').waitFor(); await shot('60-supplier-prices')

    // Picked with the supplier chosen, it starts at their price; for a supplier chosen later, the page offers it.
    await page.goto(`${BASE}/admin/purchase-orders/new`); await page.getByLabel('Find an item').fill('OIL-1'); await page.keyboard.press('Enter'); const cost = page.getByLabel(/^Cost each: .*500 ml/); await cost.fill('9'); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByText('Their list: $7.25').waitFor(); assert.equal(await cost.inputValue(), '9', 'nothing changes by itself')
    await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await page.waitForFunction(() => [...document.querySelectorAll('input')].some(i => i.value === '12.00')); await shot('61-order-their-prices')
    await page.getByRole('button', { name: 'Use their prices' }).click(); await page.waitForFunction(() => [...document.querySelectorAll('input')].some(i => i.value === '7.25')); assert.equal(await page.getByText(/^Their list/).count(), 0)
    await page.goto(BASE + product); await page.getByRole('heading', { name: 'What suppliers ask' }).waitFor(); await page.getByRole('row').filter({ hasText: 'BM-77' }).getByText('$12.00').waitFor(); await shot('62-what-suppliers-ask')
  })
  return { supplierPrices }
}
