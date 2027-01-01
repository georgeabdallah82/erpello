import assert from 'node:assert/strict'
import { gtinCheckDigit } from '../../lib/barcode-codes'

// The faster counter: an unknown item, weighed goods, an exchange, gift receipts and shelf labels. Signed in as the owner of company A, with a till open.
type Kit = { BASE: string; page: any; browser: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shotOf: (page: any, name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export async function counterChecks({ BASE, page: first, browser, check, shotOf, sql }: Kit) {
  const context = await browser.newContext({ storageState: await first.context().storageState(), viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'en-GB' }), page = await context.newPage(); context.setDefaultTimeout(8000)
  const dialog = page.getByRole('dialog'), closed = () => dialog.waitFor({ state: 'detached' }), cart = page.locator('.till-cart'), pane = page.locator('.till-paying'), shot = (name: string) => shotOf(page, name), ean = (b: string) => b + gtinCheckDigit(b)
  const scan = async (code: string) => { await page.getByLabel('Find an item').fill(code); await page.keyboard.press('Enter') }, pay = () => cart.getByRole('button', { name: 'Pay', exact: true }).click(), finish = () => pane.getByRole('button', { name: 'Finish the sale' }).click(), due = (m: string) => cart.locator('.till-pay').getByText(m, { exact: true }).waitFor()
  const saved = async () => { const h = dialog.getByRole('heading', { name: /^Sale S-\d+ is saved$/ }); await h.waitFor(); return (await h.textContent())!.match(/S-\d+/)![0] }, next = async () => { await dialog.getByRole('button', { name: 'Next sale' }).click(); await closed() }
  const soap = ean('528999000001'), mug = ean('528999000002'); let sale = ''
  const add = async (code: string, name: string, price: string) => { await scan(code); await page.getByText(`Nothing has the barcode ${code}.`).waitFor(); await page.getByRole('button', { name: 'Add it as a new item' }).click(); await dialog.getByLabel('Name', { exact: true }).fill(name); await dialog.getByLabel('Price', { exact: true }).fill(price); await dialog.getByLabel('How many are on the shelf').fill('5') }
  try {
    await check('an unknown barcode becomes an item and is sold, with a gift receipt', async () => {
      await page.goto(`${BASE}/admin/till`); await cart.waitFor(); await add(soap, 'Rose soap', '3'); await shot('120-quick'); await dialog.getByRole('button', { name: 'Add and sell' }).click(); await closed(); await due('$3.00')
      await pay(); await finish(); sale = await saved(); await shot('121-done'); const gift = page.locator('.print-sheet').filter({ hasText: 'Gift receipt' }); const text = await gift.textContent(); assert.match(text!, /Rose soap/); assert.match(text!, new RegExp(sale)); assert.doesNotMatch(text!, /\$|3\.00/); await next()
      const [p] = await sql(`SELECT p."basePrice"::int AS price, i.quantity::int AS n FROM "Product" p JOIN "InventoryItem" i ON i."productId" = p.id WHERE p.barcode = '${soap}'`); assert.deepEqual(p, { price: 300, n: 4 })
    })
    await check('the scale is set up, and its labels give the item and the weight', async () => {
      const [kilo] = await sql(`SELECT p.id, p.name FROM "Product" p WHERE p.measure = 'KG' AND p.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p.id) LIMIT 1`); assert.ok(kilo, 'something is sold by the kilo')
      await sql(`INSERT INTO "ProductBarcode" ("code", "productId") VALUES ('00777', '${kilo.id}')`)
      const label = ean('210077700350'); await page.goto(`${BASE}/admin/till/setup`); await page.getByLabel('The barcode holds').selectOption('The weight in grams'); await page.getByLabel('Try a label').fill(label); await page.getByText('Item 00777, weight 0.35 kg').waitFor(); await shot('122-scale')
      const form = page.locator('form').filter({ hasText: 'Barcodes from your scale' }); await form.getByRole('button', { name: 'Save' }).click(); await form.getByText('Saved').waitFor()
      await page.goto(`${BASE}/admin/till`); await cart.waitFor(); await scan(label); await cart.locator('.till-line').filter({ hasText: kilo.name }).filter({ hasText: '0.35' }).waitFor(); await cart.getByRole('button', { name: 'Start over' }).click()
    })
    await check('an exchange: what comes back pays for part of the new sale', async () => {
      await add(mug, 'Blue mug', '5'); await dialog.getByRole('button', { name: 'Add and sell' }).click(); await closed(); await due('$5.00')
      await cart.getByRole('button', { name: 'Exchange' }).click(); await dialog.getByLabel('Number on the first receipt').fill('99999'); await dialog.getByRole('button', { name: 'Find the sale' }).click(); await dialog.getByRole('alert').waitFor()
      await dialog.getByLabel('Number on the first receipt').fill(sale); await dialog.getByRole('button', { name: 'Find the sale' }).click(); await dialog.getByLabel('Going back: Rose soap').fill('1'); await shot('123-exchange'); await dialog.getByRole('button', { name: 'Take $3.00 off this sale' }).click(); await closed(); await due('$2.00'); await shot('124-exchange-cart')
      await pay(); await pane.getByText('Exact. No change.').waitFor(); await finish(); const n = await saved(); await next()
      assert.deepEqual(await sql(`SELECT method, p.amount::int FROM "TillPayment" p JOIN "Order" o ON o.id = p."orderId" WHERE "orderNumber" = '${n}' ORDER BY method`), [{ method: 'CASH', amount: 200 }, { method: 'EXCHANGE', amount: 300 }])
      const [{ id }] = await sql(`SELECT id FROM "Order" WHERE "orderNumber" = '${n}'`); await page.goto(`${BASE}/admin/till/sales/${id}`); await page.getByText(new RegExp(`came back from sale ${sale}`)).waitFor(); await shot('125-exchange-sale')
      // From the sale's own page, and for something cheaper: the rest is given back.
      await page.getByRole('link', { name: 'Exchange', exact: true }).click(); await dialog.getByLabel('Going back: Blue mug').fill('1'); await dialog.getByRole('button', { name: 'Take $5.00 off this sale' }).click(); await closed(); await scan(soap); await cart.getByText('Give back').waitFor(); await pay(); await pane.getByText('$2.00').first().waitFor(); await shot('126-give-back'); await finish(); await saved(); await next()
      assert.deepEqual((await sql(`SELECT p.barcode, i.quantity::int AS n FROM "Product" p JOIN "InventoryItem" i ON i."productId" = p.id WHERE p.barcode IN ('${soap}', '${mug}') ORDER BY 1`)).map(r => r.n), [4, 5])
    })
    await check('price labels for the shelf', async () => {
      const [{ id }] = await sql(`SELECT id FROM "Product" WHERE barcode = '${mug}'`); await page.goto(`${BASE}/admin/labels?products=${id}`); await page.getByLabel('What they are for').selectOption('For the shelf, with a big price'); await page.locator('.label-preview .label-shelf').getByText('$5.00').waitFor(); await shot('127-shelf')
    })
  } finally { await context.close() }
}
