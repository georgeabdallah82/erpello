import assert from 'node:assert/strict'

// Invoices with VAT, payments, credit notes and what customers owe. As the owner of company A, after the customers.
export const INVOICE_PAGES = ['/admin/invoices', '/admin/invoices/new', '/admin/receivables']
type Kit = { BASE: string; page: any; password: string; customer: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export async function invoiceChecks({ BASE, page, password, customer, check, shot, sql }: Kit): Promise<{ invoice: string; payment: string; pages: Record<string, string> }> {
  const dialog = page.getByRole('dialog'), press = (name: string) => dialog.getByRole('button', { name, exact: true }).click(), closed = () => dialog.waitFor({ state: 'detached' }), last = () => page.url().split('?')[0].split('/').at(-1)!, money = (n: number) => `$${(n / 100).toFixed(2)}`
  const whoever = async (then: any) => { await Promise.race([page.getByLabel('Password or code').waitFor(), then.waitFor()]); if (await page.getByLabel('Password or code').count()) { await page.getByLabel('Password or code').fill(password); await page.getByRole('button', { name: 'Continue' }).click() } await then.waitFor() }
  const shelf = async () => (await sql(`SELECT sum(i.quantity)::int AS n FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" WHERE v.sku = 'OIL-2'`))[0].n
  let invoice = '', credit = '', total = 0, vat = 0
  await check('the company sets its VAT, and a customer their days to pay and limit', async () => {
    await page.goto(`${BASE}/admin/settings`); await page.getByLabel('VAT you charge (%)').fill('11'); await page.getByLabel('At the foot of invoices').fill('Thank you.'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor(); await shot('67-vat')
    await page.goto(`${BASE}/admin/receivables/${customer}`); await page.getByRole('button', { name: 'Days to pay and limit' }).click(); await dialog.getByLabel('Days to pay', { exact: true }).fill('30'); await dialog.getByLabel('The most they may owe').fill('20'); await press('Save'); await closed(); await page.getByText('They may owe up to $20.00.').waitFor()
  })
  await check('an invoice at the customer’s own prices, with VAT, takes the goods out of stock; over the limit is asked', async () => {
    const before = await shelf()
    await page.goto(`${BASE}/admin/invoices`); await page.getByText('Nobody has an unpaid invoice.').waitFor(); await page.getByRole('link', { name: 'New invoice' }).click(); await page.getByLabel('Customer', { exact: true }).fill('nazih'); await page.getByRole('button', { name: /Em Nazih Restaurant/ }).click()
    await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); const price = page.getByLabel(/^Price each: Koura/); await price.waitFor(); await page.waitForFunction(() => (document.querySelector('input[aria-label^="Price each: Koura"]') as HTMLInputElement)?.value)
    const own = (await sql(`SELECT COALESCE(v.price, p."basePrice")::int AS n FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" WHERE v.sku = 'OIL-2'`))[0].n, each = Math.round(Number(await price.inputValue()) * 100); assert.equal(each, own - Math.round(own / 10), 'their group has 10% off')
    await page.getByLabel(/^Quantity: Koura/).fill('2'); await page.getByRole('button', { name: 'Add a line without an item' }).click(); await page.getByLabel('Description 2').fill('Delivery'); await page.getByLabel('Price each: Delivery').fill('5'); total = each * 2 + 500; vat = each * 2 - Math.round(each * 2 / 1.11) + 500 - Math.round(500 / 1.11)
    await page.locator('.totals').getByText(money(total)).waitFor(); await page.locator('.totals').getByText(money(vat)).waitFor(); await page.getByLabel(/^Pounds for a dollar \(/).fill('89500'); await shot('68-invoice-new')
    await page.getByRole('button', { name: 'Save the invoice' }).click(); await page.getByRole('alert').filter({ hasText: 'may owe up to $20.00' }).waitFor(); await page.getByRole('button', { name: 'Save anyway' }).click()
    await page.getByRole('heading', { name: 'INV-00001' }).waitFor(); invoice = last(); await page.locator('.title').getByText('Not paid').waitFor(); assert.equal(await shelf(), before - 2); await page.locator('.card').getByText(`LBP\u00a0${Math.round(total * 895).toLocaleString('en-US')}`).waitFor(); await shot('69-invoice')
    await page.emulateMedia({ media: 'print' }); await shot('70-invoice-paper'); await page.emulateMedia({ media: 'screen' }); assert.match(await page.locator('.print-sheet').textContent(), /123456-601.*Tax invoice.*INV-00001.*Em Nazih Restaurant.*VAT 11%.*Thank you\./)
  })
  await check('it is paid in pounds, with a receipt', async () => {
    await page.getByRole('button', { name: 'Record a payment' }).click(); await dialog.getByLabel('How', { exact: true }).selectOption({ label: 'Cash in pounds' }); assert.equal(await dialog.getByLabel('Pounds for a dollar').inputValue(), '89500'); await dialog.getByLabel('Pounds received').fill('895000'); await dialog.getByText('That is $10.00.').waitFor(); await shot('71-receive'); await press('Save the payment'); await closed()
    await page.locator('.title').getByText('Partly paid').waitFor(); await page.locator('.record-main').getByRole('link', { name: 'RCT-00001' }).click(); await page.getByRole('heading', { name: 'Receipt RCT-00001' }).waitFor(); await page.getByText('LBP\u00a0895,000').first().waitFor(); await shot('72-receipt')
  })
  await check('goods that come back get a credit note, and go back on the shelf', async () => {
    const before = await shelf(); await page.goto(`${BASE}/admin/invoices/${invoice}`); await page.getByRole('button', { name: 'Credit note', exact: true }).click(); await dialog.getByLabel(/^Going back: Koura/).fill('1'); await dialog.getByLabel('Reason').fill('Broken cap'); await shot('73-credit'); await press('Save the credit note'); await page.getByRole('heading', { name: 'Credit note CN-00001' }).waitFor(); credit = last(); assert.equal(await shelf(), before + 1); await shot('74-credit-note')
    await page.goto(`${BASE}/admin/invoices/${invoice}`); await page.locator('.record-main').getByRole('link', { name: 'CN-00001' }).waitFor(); await page.locator('.card .totals').getByText('$10.00').waitFor(); assert.equal(await page.getByRole('button', { name: /^Void: INV/ }).count(), 0)
  })
  await check('a wrong invoice is voided and its goods come back; what is owed is the same everywhere, and in the books', async () => {
    const before = await shelf()
    await page.goto(`${BASE}/admin/invoices/new?customer=${customer}`); await page.getByText(/^They already owe/).waitFor(); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await page.getByLabel(/^Price each: Koura/).fill('1'); await page.getByRole('button', { name: 'Save the invoice' }).click(); await page.getByRole('heading', { name: 'INV-00002' }).waitFor(); assert.equal(await shelf(), before - 1)
    await page.getByRole('button', { name: 'Void: INV-00002' }).click(); await page.getByLabel('Why', { exact: true }).fill('Wrong customer'); await press('Void'); await whoever(page.getByText('Voided: Wrong customer')); assert.equal(await shelf(), before)
    const [{ owed }] = await sql(`SELECT sum(amount)::int AS owed FROM "CustomerAccountEntry" WHERE "voidedAt" IS NULL`); assert.ok(owed > 0 && owed < total - 1000)
    await page.goto(`${BASE}/admin/receivables`); await page.getByRole('row').filter({ hasText: 'Em Nazih Restaurant' }).filter({ hasText: money(owed) }).waitFor(); await shot('75-who-owes'); await page.getByRole('link', { name: 'Em Nazih Restaurant' }).click(); await page.getByText(`They owe you ${money(owed)}.`).waitFor(); await page.getByRole('row').filter({ hasText: 'INV-00002' }).filter({ hasText: 'Wrong customer' }).waitFor(); await shot('76-customer-statement')
    await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').filter({ hasText: /New entries: \d+/ }).waitFor()
    const sums = Object.fromEntries((await sql(`SELECT a."systemKey" AS k, sum(l.debit - l.credit)::int AS n FROM "JournalLine" l JOIN "LedgerAccount" a ON a.id = l."accountId" GROUP BY 1`)).map(r => [r.k, r.n])); assert.equal(sums.receivable, owed); const [{ n }] = await sql(`SELECT (SELECT sum("vatAmount") FROM "CustomerInvoice" WHERE "voidedAt" IS NULL)::int - (SELECT sum("vatAmount") FROM "CreditNote")::int AS n`); assert.equal(sums.tax, -n)
  })
  const [{ id: payment }] = await sql(`SELECT id FROM "CustomerAccountEntry" WHERE type = 'PAYMENT'`)
  return { invoice, payment, pages: { invoice: `/admin/invoices/${invoice}`, creditNote: `/admin/credit-notes/${credit}`, receipt: `/admin/receipts/${payment}`, customerStatement: `/admin/receivables/${customer}` } }
}
