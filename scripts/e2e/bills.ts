import assert from 'node:assert/strict'

// Supplier bills, payments and returns, as the owner of company A after the books checks: the delivery of 8 at $7.50 plus 11% has a bill of $66.60.
type Kit = { BASE: string; page: any; password: string; order: string; supplier: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export const BILL_PAGES = ['/admin/bills', '/admin/payables']
export async function billChecks({ BASE, page, password, order, supplier, check, shot, sql }: Kit) {
  const dialog = page.getByRole('dialog'), press = (name: string) => dialog.getByRole('button', { name, exact: true }).click(), gone = () => dialog.waitFor({ state: 'detached' })
  let bill = '', service = ''
  await check('a delivery has its bill, and part of it is paid', async () => {
    await page.goto(BASE + order); await page.locator('.record-main').getByRole('link', { name: 'BILL-00001' }).click(); await page.getByRole('heading', { name: 'BILL-00001' }).waitFor(); bill = new URL(page.url()).pathname; await page.getByText('INV-77').waitFor()
    await page.getByRole('button', { name: 'Record a payment' }).click(); assert.equal(await page.getByLabel('Amount', { exact: true }).inputValue(), '66.60'); await page.getByLabel('Amount', { exact: true }).fill('20'); await page.getByLabel('How', { exact: true }).selectOption({ label: 'Cheque' }); await page.getByLabel('Receipt or cheque number').fill('CHQ-9'); await shot('32-pay'); await press('Save the payment'); await gone()
    await page.locator('.title').getByText('Partly paid').waitFor(); await page.locator('.totals').getByText('$46.60').waitFor(); await page.getByText('CHQ-9').waitFor()
  })
  await check('goods go back: off the shelf, out of their lot, and off what is owed', async () => {
    const lot = () => sql(`SELECT i.quantity::int AS shelf, b.remaining::int AS lot FROM "StockBatch" b JOIN "InventoryItem" i ON i.id = b."inventoryId" WHERE b.lot = 'LOT-C'`), [before] = await lot()
    await page.getByRole('button', { name: 'Return goods' }).click(); await page.getByLabel(/^Going back: Koura olive oil/).fill('2'); await page.getByLabel('Reason').fill('Leaking bottles'); await dialog.getByText('Goods $15.00, VAT $1.65, total $16.65.').waitFor(); await shot('33-return'); await press('Return goods'); await gone()
    await page.getByRole('cell', { name: 'RET-00001', exact: true }).waitFor(); await page.locator('.totals').getByText('$29.95').waitFor(); assert.deepEqual((await lot())[0], { shelf: before.shelf - 2, lot: before.lot - 2 }); assert.equal(await page.getByRole('button', { name: /^Void: BILL/ }).count(), 0); await shot('34-bill')
  })
  await check('a bill by hand follows the supplier’s VAT and days to pay; a mistake is voided after confirming who it is', async () => {
    await page.goto(`${BASE}/admin/bills`); await page.getByRole('link', { name: 'New bill' }).click(); await page.getByRole('heading', { name: 'New bill' }).waitFor(); await page.getByLabel('Supplier', { exact: true }).selectOption({ label: 'Bekaa Mills' }); await page.getByLabel('Description 1').fill('Transport to Hamra'); await page.getByLabel('Price each 1').fill('50'); assert.equal(await page.getByLabel('VAT on the bill').inputValue(), '5.50')
    const [issued, due] = [await page.getByLabel('Bill date').inputValue(), await page.getByLabel('Due on').inputValue()]; assert.equal((Date.parse(due) - Date.parse(issued)) / 86_400_000, 30); await shot('35-bill-new'); await page.getByRole('button', { name: 'Save the bill' }).click(); await page.getByRole('heading', { name: 'BILL-00002' }).waitFor(); service = new URL(page.url()).pathname
    await page.getByRole('button', { name: 'Void: BILL-00002' }).click(); await page.getByLabel('Why', { exact: true }).fill('Entered twice'); await press('Void')
    // The question who it is only comes when the last answer is older than ten minutes.
    await Promise.race([page.getByLabel('Password or code').waitFor(), page.getByText('Voided: Entered twice').waitFor()]); if (await page.getByLabel('Password or code').count()) { await page.getByLabel('Password or code').fill(password); await page.getByRole('button', { name: 'Continue' }).click() }
    await page.getByText('Voided: Entered twice').waitFor(); assert.equal(await page.getByRole('button', { name: 'Record a payment' }).count(), 0)
  })
  await check('what is owed is right on every page, a deposit is asked about, and the books agree', async () => {
    await page.goto(`${BASE}/admin/payables`); await page.getByRole('row').filter({ hasText: 'Bekaa Mills' }).filter({ hasText: '$29.95' }).waitFor(); await shot('36-owed')
    await page.getByRole('button', { name: 'Pay: Bekaa Mills' }).click(); await page.getByLabel('Amount', { exact: true }).fill('40'); await press('Save the payment'); await dialog.getByRole('alert').filter({ hasText: 'more than you owe Bekaa Mills' }).waitFor(); await page.getByRole('checkbox', { name: /^Paying ahead/ }).check(); await press('Save the payment'); await gone()
    await page.getByRole('link', { name: 'Bekaa Mills' }).click(); await page.getByText('You have paid them $10.05 ahead.').waitFor(); await page.getByRole('row').filter({ hasText: 'BILL-00002' }).filter({ hasText: 'Entered twice' }).waitFor(); await shot('37-statement'); await page.emulateMedia({ media: 'print' }); await shot('38-statement-paper'); await page.emulateMedia({ media: 'screen' }); assert.match(await page.locator('.print-sheet').textContent(), /Bekaa Mills.*RET-00001/)
    await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').filter({ hasText: /New entries: \d+/ }).waitFor(); await page.getByRole('row').filter({ hasText: 'Suppliers to pay' }).filter({ hasText: '$10.05' }).waitFor()
    const [{ owed }] = await sql(`SELECT sum(l.credit - l.debit)::int AS owed FROM "JournalLine" l JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE a."systemKey" = 'payable'`); assert.equal(owed, -1005)
    await page.goto(`${BASE}/admin/books/entries`); await page.getByRole('link', { name: /^RET-00001/ }).click(); await page.waitForURL(BASE + bill)
  })
  const [{ id: payment }] = await sql(`SELECT id FROM "SupplierPayment" WHERE method = 'CASH'`)
  return { bill: bill.split('/').at(-1)!, service: service.split('/').at(-1)!, payment: payment as string, pages: { bill, 'bill-void': service, statement: `/admin/payables/${supplier}` } as Record<string, string> }
}
