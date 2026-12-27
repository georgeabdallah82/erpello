import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readTable } from '@/lib/table-file'
import { buildXlsx } from '@/lib/xlsx'

// The stock screens, driven as the owner of company A with the oil the product checks made (sizes OIL-1 and OIL-2).
// Gives back what company B must never be able to reach.
type Kit = { BASE: string; page: any; password: string; product: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const STOCK_PAGES = ['/admin/stock', '/admin/transfers', '/admin/stock-takes', '/admin/locations']

export async function stockChecks({ BASE, page, password, product, check, shot, sql }: Kit) {
  const shelf = async () => Object.fromEntries((await sql('SELECT l.name || \' \' || v.sku AS k, i.quantity AS n FROM "InventoryItem" i JOIN "StoreLocation" l ON l.id = i."locationId" JOIN "ProductVariant" v ON v.id = i."variantId"')).map(r => [r.k, r.n]))
  const inDialog = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  const status = (text: string) => page.getByRole('status').filter({ hasText: text }).waitFor()
  await check('stock asks for a location first; the first one becomes the usual one', async () => {
    await page.goto(`${BASE}/admin/stock`); await page.getByText('First add your shop or warehouse').waitFor(); await page.getByRole('main').getByRole('link', { name: 'Locations' }).click()
    for (const name of ['Hamra shop', 'Dora warehouse']) { await page.getByRole('button', { name: 'Add a location' }).click(); await page.getByLabel('Name').fill(name); await page.getByRole('dialog').getByLabel('Address').fill('Main street'); await page.getByRole('button', { name: 'Save' }).click(); await page.getByRole('cell', { name, exact: true }).waitFor() }
    assert.match(await page.getByRole('row').filter({ hasText: 'Hamra shop' }).innerText(), /Usual location/); await shot('15-locations')
  })
  let take = '', transfer = ''
  await check('opening stock is counted with a scanner and from a sheet, and posted after confirming it is them', async () => {
    await page.goto(`${BASE}/admin/stock-takes`); await page.getByRole('button', { name: 'Start a stock take' }).click()
    assert.ok(await page.getByRole('checkbox', { name: 'Opening stock' }).isChecked()); await inDialog('Start a stock take'); await page.waitForURL(/stock-takes\/[\w-]+$/); take = new URL(page.url()).pathname
    // A scanner types the code and presses Enter; the box for the number is ready at once.
    await page.getByLabel('Find an item').fill('oil-2'); await page.keyboard.press('Enter'); await page.getByLabel(/^How many of Koura olive oil/).waitFor(); await page.locator('#counted:focus').waitFor()
    await page.keyboard.type('10'); await page.keyboard.press('Enter'); await status('10 counted'); await page.locator('#find-item:focus').waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the list' }).click()])
    const { headers, rows } = await readTable(new Uint8Array(readFileSync(await download.path()))), at = headers.indexOf('Counted'); assert.deepEqual(rows.map(r => r.cells[0]), ['OIL-2', 'OIL-1'], 'by size: 1 l, 500 ml')
    const upload = async (counts: Record<string, string>) => page.getByLabel('Upload the filled list').setInputFiles({ name: 'counts.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(await buildXlsx([{ name: 'x', rows: [headers, ...rows.map(r => headers.map((_, i) => (i === at ? counts[r.cells[0]] ?? '' : r.cells[i] ?? '')))] }])) })
    await upload({ 'OIL-1': 'many' }); await page.getByText('“many” is not a whole number').waitFor(); await upload({ 'OIL-1': '24' }); await status('Counts read from the file: 1')
    await page.getByRole('row').filter({ hasText: 'OIL-1' }).getByText('+24').waitFor(); assert.deepEqual(await shelf(), { 'Hamra shop OIL-1': 0, 'Hamra shop OIL-2': 0 }, 'counting changes nothing'); await shot('16-stock-take')
    await page.getByRole('button', { name: 'Post', exact: true }).click(); await inDialog('Post')
    // Asked for the password unless it was given in the last few minutes.
    const ask = page.getByLabel('Password or code'), done = page.locator('.note').getByText(/^Posted .+\d/); await ask.or(done).first().waitFor()
    if (await ask.isVisible()) { await ask.fill(password); await page.getByRole('button', { name: 'Continue' }).click() }
    await done.waitFor(); assert.deepEqual(await shelf(), { 'Hamra shop OIL-1': 24, 'Hamra shop OIL-2': 10 }); assert.equal(await page.getByRole('button', { name: 'Post', exact: true }).count(), 0)
  })
  await check('a transfer is saved, sent and received, and what did not arrive is lost stock', async () => {
    await page.goto(`${BASE}/admin/transfers`); await page.getByRole('link', { name: 'New transfer' }).click()
    await page.getByLabel('Find an item').fill('koura'); await page.getByRole('list', { name: 'Matching items' }).getByRole('button', { name: /OIL-2/ }).click()
    await page.getByLabel(/^Quantity: /).fill('50'); await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForURL(/transfers\/(?!new)[\w-]+$/); transfer = new URL(page.url()).pathname
    // More than there is: said by name, and nothing moves. Then the right number, saved and sent in one go.
    await page.getByRole('button', { name: 'Send', exact: true }).click(); await inDialog('Send'); await page.getByRole('alert').filter({ hasText: 'Not enough of Koura olive oil' }).waitFor()
    await page.getByLabel(/^Quantity: /).fill('5'); await page.getByRole('button', { name: 'Send', exact: true }).click(); await inDialog('Send'); await page.locator('.title').getByText('On its way').waitFor(); assert.equal((await shelf())['Hamra shop OIL-2'], 5)
    await page.getByLabel(/^Arrived: /).fill('4'); await page.getByText('Pieces that didn’t arrive: 1').waitFor(); await shot('17-transfer'); await page.getByRole('button', { name: 'Receive' }).click(); await inDialog('Receive')
    await page.locator('.title').getByText('Received', { exact: true }).waitFor(); assert.deepEqual(await shelf(), { 'Hamra shop OIL-1': 24, 'Hamra shop OIL-2': 5, 'Dora warehouse OIL-2': 4 })
  })
  await check('stock is corrected by hand on what is there now, and the item shows everything that happened', async () => {
    await page.goto(`${BASE}/admin/stock`); await page.getByRole('row').filter({ hasText: 'OIL-2' }).getByRole('link').click(); await page.getByRole('heading', { name: 'Koura olive oil' }).waitFor()
    await page.getByRole('button', { name: /^Change: .*Dora warehouse/ }).last().click(); await page.getByLabel('How many there are').fill('6'); await page.getByLabel('Why').fill('Counted again')
    // Someone else adds one meanwhile: refused, shown as it is now, and saved the second time.
    await sql(`WITH one AS (UPDATE "InventoryItem" i SET quantity = 5 FROM "StoreLocation" l WHERE l.id = i."locationId" AND l.name LIKE 'Dora%' AND i.quantity = 4 RETURNING i.id, i."productId", i."variantId")
      INSERT INTO "InventoryMovement" (id, "inventoryId", type, quantity, "unitCost", reason) SELECT 'meanwhile', one.id, 'ADJUSTMENT', 1, COALESCE(v."costPrice", p."costPrice"), 'found' FROM one JOIN "Product" p ON p.id = one."productId" LEFT JOIN "ProductVariant" v ON v.id = one."variantId"`)
    await inDialog('Save'); await page.getByRole('alert').filter({ hasText: 'There are 5 now' }).waitFor(); await page.getByText('On hand now: 5').waitFor(); await inDialog('Save'); await page.getByRole('dialog').waitFor({ state: 'detached' })
    assert.equal((await shelf())['Dora warehouse OIL-2'], 6)
    for (const text of ['Counted again', 'Opening stock', 'Missing from transfer', 'TR-00001']) await page.getByRole('cell').filter({ hasText: text }).first().waitFor()
    await shot('18-stock-item'); await page.goto(`${BASE}/admin/stock?q=oil-1`); await page.getByRole('row').filter({ hasText: 'OIL-1' }).waitFor(); assert.equal(await page.getByRole('row').count(), 2); await page.goto(`${BASE}/admin/stock`); await shot('19-stock')
  })
  const [{ id: location }] = await sql(`SELECT id FROM "StoreLocation" WHERE name LIKE 'Hamra%'`)
  return { location: location as string, take, transfer, pages: { 'stock-item': `/admin/stock/${product}`, transfer, 'stock-take': take } as Record<string, string> }
}
