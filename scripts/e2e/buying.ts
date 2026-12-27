import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// Suppliers, what to reorder and purchase orders, driven as the owner of company A after the batch checks (Hamra shop: 14 of OIL-1).
type Kit = { BASE: string; page: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const BUYING_PAGES = ['/admin/reorder', '/admin/purchase-orders', '/admin/suppliers']

export async function buyingChecks({ BASE, page, check, shot, sql }: Kit) {
  const inDialog = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  const shelf = async () => (await sql(`SELECT i.quantity AS n FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "StoreLocation" l ON l.id = i."locationId" WHERE v.sku = 'OIL-1' AND l.name = 'Hamra shop'`))[0].n
  await check('a supplier is added with the way to reach them', async () => {
    await page.goto(`${BASE}/admin/suppliers`); await page.getByRole('button', { name: 'Add a supplier' }).click()
    for (const [label, value] of [['Name', 'Bekaa Mills'], ['Person to ask for', 'Samir'], ['WhatsApp or phone', '70 123 456'], ['Email', 'orders@mills.example'], ['VAT they charge (%)', '11'], ['Days to pay', '30']]) await page.getByRole('dialog').getByLabel(label, { exact: true }).fill(value)
    await page.getByRole('dialog').getByLabel('Send orders in').selectOption('ar'); await inDialog('Save'); await page.getByRole('row').filter({ hasText: 'Bekaa Mills' }).waitFor(); await shot('22-suppliers')
  })
  let order = ''
  await check('what runs low becomes a draft order, and is not offered again', async () => {
    await sql(`UPDATE "InventoryItem" SET "lowStockThreshold" = 20 WHERE id IN (SELECT i.id FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" WHERE v.sku = 'OIL-1')`)
    await page.goto(`${BASE}/admin/reorder`); assert.equal(await page.getByLabel(/^Buy: Koura olive oil/).inputValue(), '7'); await page.getByLabel(/^Buy: Koura olive oil/).fill('12'); await shot('23-reorder')
    await page.getByRole('button', { name: 'Make draft orders' }).click(); await page.waitForURL(/purchase-orders\/[\w-]+$/); order = new URL(page.url()).pathname
    await page.goto(`${BASE}/admin/reorder`); await page.getByText('Nothing needs ordering now').waitFor()
  })
  await check('the order is priced and placed, and reads in the supplier’s language on paper and in the message', async () => {
    await page.goto(BASE + order); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); assert.equal(await page.getByLabel('Supplier’s VAT (%)').inputValue(), '11')
    await page.getByLabel(/^Cost each: /).fill('7.50'); await page.locator('.totals').getByText('$99.90').waitFor(); await shot('24-order-draft')
    await page.getByRole('button', { name: 'Place the order' }).click(); await inDialog('Place the order'); await page.getByText('Ordered', { exact: true }).first().waitFor()
    const chat = new URL(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')); assert.equal(chat.pathname, '/96170123456'); assert.match(chat.searchParams.get('text')!, /\u0645\u0631\u062d\u0628\u0627[^]*- 12 x Koura olive oil \(500 ml\) \[OIL-1\][^]*Hamra shop/); assert.doesNotMatch(chat.searchParams.get('text')!, /7\.50/)
    assert.match(await page.locator('.paper').textContent(), /\u0623\u0645\u0631 \u0634\u0631\u0627\u0621.*Bekaa Mills.*\$99\.90/); if (process.env.SHOTS) writeFileSync(`${process.env.SHOTS}/order.pdf`, await page.pdf({ format: 'A4', printBackground: true }))
    assert.equal(await shelf(), 14, 'ordering moves no stock')
  })
  await check('a delivery comes in part, with its lot; the rest is not coming; the item shows where it came from', async () => {
    await page.getByRole('checkbox', { name: /^Record lots/ }).check(); await page.getByLabel(/^Arrived now: /).fill('8'); await page.getByLabel(/^Lot: /).fill('LOT-C'); await page.getByLabel(/^Expires: /).fill('2030-01-31'); await page.getByLabel('Supplier’s invoice or delivery number').fill('INV-77'); await shot('25-receive')
    await page.getByRole('button', { name: 'Receive', exact: true }).click(); await page.getByRole('dialog').getByText('8 pieces worth $60.00').waitFor(); await inDialog('Receive'); await page.getByText('Goods $60.00, VAT $6.60, total $66.60.').waitFor(); assert.equal(await shelf(), 22); assert.equal(await page.getByLabel(/^Arrived now: /).inputValue(), '4')
    await page.getByRole('button', { name: 'The rest isn’t coming' }).click(); await inDialog('The rest isn’t coming'); await page.locator('.title').getByText('Received', { exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: 'Receive', exact: true }).count(), 0); await shot('26-order')
    await page.getByRole('link', { name: 'LOT-C' }).click(); await page.getByRole('heading', { name: 'Batches and expiry' }).waitFor(); await page.getByRole('row').filter({ hasText: 'LOT-C' }).getByRole('link').click(); await page.getByRole('cell').filter({ hasText: 'Delivery' }).getByRole('link', { name: 'PO-00001' }).click(); await page.getByRole('heading', { name: 'PO-00001' }).waitFor()
  })
  // One more, left open, for the page checks and for company B to reach for.
  await page.goto(`${BASE}/admin/purchase-orders`); await page.getByRole('link', { name: 'New purchase order' }).click(); await page.getByRole('heading', { name: 'New purchase order' }).waitFor(); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await page.getByLabel(/^Cost each: /).fill('14'); await page.getByRole('button', { name: 'Save draft' }).click(); await page.waitForURL(/purchase-orders\/(?!new)[\w-]+$/)
  const draft = new URL(page.url()).pathname, supplier = (await sql(`SELECT id FROM "Supplier" WHERE name = 'Bekaa Mills'`))[0].id as string
  assert.deepEqual(await sql(`SELECT "supplierId", "vatBps" FROM "PurchaseOrder" WHERE id = '${draft.split('/').at(-1)}'`), [{ supplierId: supplier, vatBps: 1100 }])
  return { order, supplier, pages: { 'order-done': order, 'order-draft': draft } as Record<string, string> }
}
