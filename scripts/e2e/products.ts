import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readTable } from '@/lib/table-file'
import { buildXlsx } from '@/lib/xlsx'

// The product screens, driven as the owner of company A. Gives back what company B must never be able to reach.
type Kit = { BASE: string; page: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const PRODUCT_PAGES = ['/admin/products', '/admin/products/new', '/admin/products/prices', '/admin/products/import', '/admin/categories', '/admin/custom-fields']

export async function productChecks({ BASE, page, check, shot, sql }: Kit) {
  // Said, and still said once the page has read the saved product again.
  const saved = async () => { const said = page.getByRole('status').filter({ hasText: 'Saved' }); await said.waitFor(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(300); assert.ok(await said.isVisible(), 'the message stays') }
  await check('a category and a custom field are added, and a second one of the same name is refused', async () => {
    await page.goto(`${BASE}/admin/categories`)
    for (const name of ['Pantry', 'pantry']) { await page.getByRole('button', { name: 'Add a category' }).click(); await page.getByLabel('Name').fill(name); await page.getByRole('button', { name: 'Save' }).click(); if (name === 'Pantry') await page.getByRole('cell', { name: 'Pantry', exact: true }).waitFor() }
    await page.getByRole('alert').filter({ hasText: 'already a category called pantry' }).waitFor()
    await page.goto(`${BASE}/admin/custom-fields`)
    await page.getByRole('button', { name: 'Add a field' }).click(); await page.getByLabel('Name').fill('Harvest'); await page.getByLabel('Kind').selectOption({ label: 'Date' }); await page.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('cell', { name: 'Harvest', exact: true }).waitFor()
  })
  let path = ''
  await check('a product with a photo, sizes, a category and a custom field is added and shown again', async () => {
    await page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Stock', exact: true }).click()
    await page.getByText('No products yet').waitFor(); await page.getByRole('link', { name: 'Add a product' }).click()
    await page.getByLabel('Name', { exact: true }).fill('Koura olive oil'); await page.getByLabel('SKU', { exact: true }).fill('OIL'); await page.getByLabel('Barcode', { exact: true }).fill('4006381333932')
    await page.getByText('The last digit doesn’t fit').waitFor(); await page.getByLabel('Barcode', { exact: true }).fill('4006381333931')
    await page.getByLabel('Supplier').fill('Koura Mills')
    await page.locator('input[type=file]').setInputFiles('brand/icons/app-icon-rounded-192.png'); await page.getByRole('img', { name: 'Photo 1' }).waitFor()
    assert.ok(await page.getByRole('img', { name: 'Photo 1' }).evaluate((i: any) => i.decode().then(() => i.naturalWidth > 0)))
    await page.getByLabel('Price', { exact: true }).fill('١٢٫٥٠'); await page.getByLabel('Cost').fill('8'); await page.getByText('Profit on each: $4.50 (36%)').waitFor()
    await page.getByLabel('Option 1', { exact: true }).fill('Size'); await page.getByLabel('Choices for option 1').fill('500 ml, 1 l'); await page.getByRole('button', { name: 'Update the list' }).click()
    await page.getByLabel('1 l: Price', { exact: true }).fill('20')
    await page.getByLabel('Pantry').check(); await page.getByLabel('Harvest').fill('2026-10-15'); await page.getByLabel('Tags').fill('oil, local')
    await page.getByRole('button', { name: 'Save' }).click(); await page.waitForURL(/\/admin\/products\/(?!new)[\w-]+$/)
    path = new URL(page.url()).pathname; await page.reload()
    assert.deepEqual([await page.getByLabel('Price', { exact: true }).inputValue(), await page.getByLabel('1 l: SKU').inputValue(), await page.getByLabel('Harvest').inputValue(), await page.getByLabel('Pantry').isChecked()], ['12.50', 'OIL-2', '2026-10-15', true])
    await shot('10-product')
  })
  await check('changes are saved, a taken code is refused by name, and leaving unsaved asks first', async () => {
    await page.getByLabel('Description').fill('Cold pressed.'); await page.getByRole('button', { name: 'Save' }).click(); await saved()
    await page.getByRole('button', { name: 'Make a copy' }).click(); await page.getByRole('heading', { name: 'Koura olive oil (copy)' }).waitFor()
    await page.getByLabel('SKU', { exact: true }).fill('4006381333931'); await page.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('alert').filter({ hasText: 'already belongs to Koura olive oil' }).waitFor()
    let asked = ''; page.once('dialog', (d: any) => { asked = d.message(); void d.dismiss() })
    await page.getByRole('navigation', { name: 'Areas' }).getByRole('link', { name: 'Home', exact: true }).click(); assert.match(asked, /not saved/); assert.match(page.url(), /products/)
    await page.getByLabel('SKU', { exact: true }).fill('OIL-B'); await page.getByRole('button', { name: 'Save' }).click(); await saved()
  })
  await check('the list finds a product by a size\'s SKU, filters, archives and deletes', async () => {
    await page.goto(`${BASE}/admin/products`); await page.getByRole('link', { name: 'Koura olive oil', exact: true }).waitFor(); await shot('11-products')
    await page.getByRole('searchbox').fill('oil-2'); await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.waitForURL('**q=oil-2**'); assert.ok(await page.getByRole('row').count() >= 2)
    await page.goto(`${BASE}/admin/products?status=DRAFT`); assert.equal(await page.getByRole('row').count(), 2)
    await page.getByLabel('Select Koura olive oil (copy)').check(); await page.getByRole('button', { name: 'Archive', exact: true }).click(); await page.getByText('No product matches').waitFor()
    await page.goto(`${BASE}/admin/products?status=ARCHIVED`); await page.getByLabel('Select every product').check(); await page.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await page.getByText('No product matches').waitFor()
    assert.equal((await sql('SELECT count(*)::int AS n FROM "Product"'))[0].n, 1)
  })
  await check('prices are shown before they change, change together, and can be put back', async () => {
    const prices = async () => (await sql('SELECT "basePrice" AS p FROM "Product" UNION ALL SELECT price FROM "ProductVariant" WHERE price IS NOT NULL ORDER BY 1')).map(r => r.p)
    await page.goto(`${BASE}/admin/products/prices`)
    await page.getByLabel('Which products').selectOption({ label: 'Pantry' }); await page.getByLabel('Percent').fill('10'); await page.getByLabel('Rounding').selectOption({ label: 'To end in .99' })
    await page.getByRole('button', { name: 'Show the new prices' }).click(); await page.getByRole('cell', { name: '$13.99' }).waitFor(); assert.deepEqual(await prices(), [1250, 2000], 'showing changes nothing'); await shot('12-prices')
    await page.getByRole('button', { name: 'Change the prices (2)' }).click(); await page.getByRole('status').filter({ hasText: 'Prices changed: 2' }).waitFor(); assert.deepEqual(await prices(), [1399, 2199])
    // Someone edits one price by hand; undo leaves that one alone.
    await sql('UPDATE "ProductVariant" SET price = 2500 WHERE price = 2199')
    await page.getByRole('button', { name: 'Undo the last change' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Undo the last change' }).click()
    await page.getByRole('alert').filter({ hasText: 'someone edited them since: 1' }).waitFor(); assert.deepEqual(await prices(), [1250, 2500])
  })
  const [{ id, photo }] = await sql('SELECT p.id, i.url AS photo FROM "Product" p JOIN "ProductImage" i ON i."productId" = p.id')
  const [{ id: category }] = await sql('SELECT id FROM "Collection"'), [{ id: field }] = await sql('SELECT id FROM "MetafieldDefinition"')
  await check('products go out to Excel, come back changed, and are saved only once the person has seen it', async () => {
    const upload = async (rows: (string | number)[][]) => page.getByLabel('Your file').setInputFiles({ name: 'products.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await buildXlsx([{ name: 'Products', rows }])) })
    await page.goto(`${BASE}/admin/products?q=koura`)
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export', exact: true }).click()])
    assert.match(download.suggestedFilename(), /^products-\d{4}-\d\d-\d\d\.xlsx$/)
    const { headers, rows } = await readTable(new Uint8Array(readFileSync(await download.path())))
    assert.deepEqual([rows.length, rows[0].cells[0], rows[0].cells[headers.indexOf('Barcode')], rows[0].cells[headers.indexOf('Field: Harvest')]], [3, 'OIL', '4006381333931', '2026-10-15'])
    await page.goto(`${BASE}/admin/products/import`)
    await upload([headers, ...rows.map(r => r.cells)]); await page.getByText('Nothing would change').waitFor()
    // A price in it is wrong and a category unknown: named row by row, and nothing can be saved.
    const bad = [['SKU', 'Name', 'Price', 'Categories', 'Stock'], ['OIL', '', '13', '', '5'], ['SOAP', 'Laurel soap', 'five', 'Bath', '9']]
    await upload(bad); await page.getByText('“five” is not a price').waitFor(); await page.getByText('no category called Bath').waitFor(); await page.getByText('Stock is not changed by this file').waitFor()
    assert.equal(await page.getByRole('button', { name: /^Import \(/ }).count(), 0); await shot('13-import-problem')
    bad[2][2] = '5'; await upload(bad); await page.getByText('no category called Bath').waitFor(); await page.getByLabel('Add categories that don’t exist yet').check(); await page.getByText('Categories that will be added: Bath').waitFor()
    await page.getByText('$13.00').waitFor(); await shot('14-import'); assert.deepEqual(await sql('SELECT count(*)::int AS n FROM "Product"'), [{ n: 1 }], 'looking changes nothing')
    // Someone else changes the product meanwhile: refused, and shown again as it is now.
    await sql('UPDATE "Product" SET "basePrice" = 1111, "updatedAt" = now()'); await page.getByRole('button', { name: 'Import (2)' }).click(); await page.getByRole('alert').filter({ hasText: 'changed since you looked' }).waitFor(); await page.getByText('$11.11').waitFor()
    await page.getByRole('button', { name: 'Import (2)' }).click(); await page.getByRole('status').filter({ hasText: 'Products added: 1. Products changed: 1. Categories added: 1.' }).waitFor()
    assert.deepEqual(await sql('SELECT sku, "basePrice" AS p, status FROM "Product" ORDER BY sku'), [{ sku: 'OIL', p: 1300, status: 'ACTIVE' }, { sku: 'SOAP', p: 500, status: 'DRAFT' }]); assert.deepEqual(await sql('SELECT count(*)::int AS n FROM "InventoryItem"'), [{ n: 0 }])
    await page.goto(`${BASE}/admin/activity`); await page.getByText('Imported products from a file').first().waitFor()
    await sql(`DELETE FROM "Product" WHERE sku = 'SOAP'`) // the checks that follow look for the oil alone
  })
  return { path, id: id as string, photo: photo as string, category: category as string, field: field as string }
}
