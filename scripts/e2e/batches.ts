import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

// Batches and labels, driven as the owner of company A after the stock checks (Hamra shop: 24 of OIL-1 and 5 of OIL-2).
type Kit = { BASE: string; page: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const BATCH_PAGES = ['/admin/batches', '/admin/labels']

export async function batchChecks({ BASE, page, check, shot, sql }: Kit) {
  const inDialog = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click()
  const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const record = async (lot: string, expires: string, count: string) => {
    await page.getByRole('button', { name: 'Record a batch' }).click(); await page.getByRole('dialog').getByLabel('Location').selectOption({ label: 'Hamra shop' })
    await page.getByLabel('Find an item').fill('OIL-1'); await page.keyboard.press('Enter'); await page.getByLabel('Lot', { exact: true }).fill(lot); await page.getByLabel(/^Expires/).fill(expires); await page.getByLabel('How many').fill(count); await inDialog('Save')
  }
  await check('batches are recorded for what is on the shelf, and no more than that', async () => {
    await page.goto(`${BASE}/admin/batches`); await page.getByText('Nothing expires in the next 90 days').waitFor()
    await record('LOT-A', ahead(-10), '10'); await page.getByRole('status').filter({ hasText: 'LOT-A' }).waitFor(); await record('LOT-B', ahead(20), '15')
    await page.getByRole('alert').filter({ hasText: 'only 14 on the shelf' }).waitFor(); await page.getByLabel('How many').fill('14'); await inDialog('Save')
    await page.getByRole('row').filter({ hasText: 'LOT-B' }).getByText(/in (19|20|21) days/).waitFor(); await page.getByRole('row').filter({ hasText: 'LOT-A' }).getByText('Expired').waitFor(); await shot('20-batches')
  })
  await check('an expired batch is written off: the stock goes down and the item shows why', async () => {
    await page.getByRole('button', { name: /^Write off: .*LOT-A/ }).click(); assert.equal(await page.getByLabel('Quantity').inputValue(), '10'); await inDialog('Write off'); await page.getByRole('row').filter({ hasText: 'LOT-A' }).waitFor({ state: 'detached' })
    assert.deepEqual((await sql(`SELECT quantity FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" WHERE v.sku = 'OIL-1' AND quantity > 0`)).map(r => r.quantity), [14])
    await page.getByRole('row').filter({ hasText: 'LOT-B' }).getByRole('link').click(); await page.getByRole('cell').filter({ hasText: 'Damaged or thrown away' }).getByRole('link', { name: 'LOT-A' }).click(); await page.getByRole('row').filter({ hasText: 'LOT-A' }).getByText('Written off: 10').waitFor()
  })
  await check('labels: items without a barcode get one, and the labels print in their real size', async () => {
    await page.goto(`${BASE}/admin/products`); await page.getByRole('checkbox', { name: /Koura olive oil$/ }).check(); await page.getByRole('link', { name: 'Print labels' }).click()
    await page.getByRole('cell', { name: 'OIL-1 SKU, no barcode' }).waitFor(); await page.getByRole('button', { name: 'Give barcodes' }).click(); await page.getByText('Barcodes given: 2').waitFor()
    await page.getByLabel(/^Labels: .*500 ml/).fill('25'); await page.getByText('Labels: 26. Pages: 2.').waitFor(); await shot('21-labels')
    await page.getByLabel('Find an item').fill('2000000000015'); await page.keyboard.press('Enter'); await page.getByText('Labels: 27. Pages: 2.').waitFor()
    const pages = async () => { const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true }), boxes = [...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map(m => [m[1], m[2]].map(n => Math.round(Number(n) / 72 * 25.4))); return { pdf, boxes } }
    const sheet = await pages(); assert.deepEqual(sheet.boxes, [[210, 297], [210, 297]]); await page.getByLabel('Label size').selectOption('roll_40x30'); await page.getByText('Pages: 27.').waitFor(); const roll = await pages(); assert.equal(roll.boxes.length, 27); assert.deepEqual(roll.boxes[0], [40, 30])
    if (process.env.SHOTS) { writeFileSync(`${process.env.SHOTS}/labels-a4.pdf`, sheet.pdf); writeFileSync(`${process.env.SHOTS}/labels-roll.pdf`, roll.pdf) }
  })
  return { batch: (await sql(`SELECT id FROM "StockBatch" WHERE lot = 'LOT-B'`))[0].id as string }
}
