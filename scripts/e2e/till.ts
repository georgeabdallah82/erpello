import assert from 'node:assert/strict'

// The till: setting it up, selling, change in two kinds of money, a manager's PIN, a return and closing. As the owner of company A.
export const TILL_PAGES = ['/admin/till', '/admin/till/sales', '/admin/till/shifts', '/admin/till/setup']
type Kit = { BASE: string; page: any; password: string; customer: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export async function tillChecks({ BASE, page, password, customer, check, shot, sql }: Kit): Promise<{ sale: string; shift: string; register: string; pages: Record<string, string> }> {
  const dialog = page.getByRole('dialog'), press = (name: string) => dialog.getByRole('button', { name, exact: true }).click(), closed = () => dialog.waitFor({ state: 'detached' }), money = (n: number) => `$${(n / 100).toFixed(2)}`, cart = page.locator('.till-cart')
  const whoever = async (then: any) => { await Promise.race([page.getByLabel('Password or code').waitFor(), then.waitFor()]); if (await page.getByLabel('Password or code').count()) { await page.getByLabel('Password or code').fill(password); await page.getByRole('button', { name: 'Continue' }).click() } await then.waitFor() }
  const [{ place, name: placeName, each }] = await sql(`SELECT l.id AS place, l.name, COALESCE(v.price, p."basePrice")::int AS each FROM "InventoryItem" i JOIN "StoreLocation" l ON l.id = i."locationId" JOIN "ProductVariant" v ON v.id = i."variantId" JOIN "Product" p ON p.id = v."productId" WHERE v.sku = 'OIL-2' AND l.status = 'ACTIVE' ORDER BY i.quantity - i.reserved DESC LIMIT 1`)
  const shelf = async () => (await sql(`SELECT i.quantity::int AS n FROM "InventoryItem" i JOIN "ProductVariant" v ON v.id = i."variantId" WHERE v.sku = 'OIL-2' AND i."locationId" = '${place}'`))[0].n, scan = async () => { await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await cart.getByRole('button', { name: /^Edit: Koura/ }).waitFor() }
  let sale = '', shift = ''
  await check('a manager sets up a register, the day’s rate, a receipt note and their PIN', async () => {
    await page.goto(`${BASE}/admin/till`); await page.getByText('There is no register to open yet.').waitFor(); await page.goto(`${BASE}/admin/till/setup`)
    await page.getByLabel('Pounds for a dollar').fill('89500'); await page.getByRole('button', { name: 'Use this rate' }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    await page.getByRole('button', { name: 'Add a register' }).click(); await dialog.getByLabel('Name', { exact: true }).fill('Front desk'); await dialog.getByLabel('Location').selectOption({ label: placeName }); await press('Save'); await closed(); await page.getByRole('row').filter({ hasText: 'Front desk' }).waitFor()
    await page.getByLabel('At the foot of every receipt').fill('See you soon.'); await page.locator('form').filter({ hasText: 'What needs a manager' }).getByRole('button', { name: 'Save' }).click(); await page.locator('form').filter({ hasText: 'What needs a manager' }).getByRole('status').waitFor()
    await page.getByLabel('New PIN').fill('4826'); await page.locator('form').filter({ hasText: 'Your PIN' }).getByRole('button', { name: 'Save' }).click(); await whoever(page.getByText('You have one.')); await shot('77-till-setup')
  })
  await check('the till is opened with a counted drawer, and a scanned item is sold with VAT; the change is in dollars and pounds', async () => {
    await page.goto(`${BASE}/admin/till`); await page.getByLabel('Cash in dollars').fill('100'); await page.getByLabel('Cash in pounds').fill('895000'); await shot('78-till-open'); await page.getByRole('button', { name: 'Open the till' }).click(); await page.getByRole('heading', { name: 'Front desk' }).waitFor()
    const before = await shelf(), total = each * 2; await scan(); await cart.getByRole('button', { name: /^One more: Koura/ }).click(); await cart.locator('.totals').getByText(money(total)).first().waitFor(); await cart.getByText('VAT 11%, inside the total').waitFor(); await shot('79-till')
    for (const lang of ['ar', 'en']) { await page.context().addCookies([{ name: 'erpello_lang', value: lang, url: BASE }]); await page.setViewportSize({ width: 390, height: 860 }); await page.reload(); await page.locator('.till-pay:enabled').waitFor(); assert.ok(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `the open till fits a phone, ${lang}`); await shot(`79-till-${lang}-390`) }
    await page.setViewportSize({ width: 1280, height: 860 })
    // A page that is closed by mistake loses nothing.
    await page.reload(); await cart.locator('.totals').getByText(money(total)).first().waitFor()
    await cart.getByRole('button', { name: 'Pay', exact: true }).click(); const given = Math.ceil(total / 5000 + 1) * 5000, over = given - total, usd = Math.floor(over / 100) * 100, lbp = Math.floor((over - usd) * 895 / 1000) * 1000; await dialog.getByLabel('Cash in dollars').fill(String(given / 100))
    const change = `Change: ${[usd ? money(usd) : '', lbp ? `LBP\u00a0${lbp.toLocaleString('en-US')}` : ''].filter(Boolean).join(' + ')}`; await dialog.getByText(change).waitFor(); await shot('80-till-pay'); await press('Finish the sale'); await dialog.getByRole('heading', { name: 'Sale S-00001 is saved' }).waitFor(); await dialog.getByText(change).waitFor(); await shot('81-till-done')
    await page.emulateMedia({ media: 'print' }); await shot('82-receipt'); await page.emulateMedia({ media: 'screen' }); assert.match(await page.locator('.print-sheet').textContent(), /123456-601.*Tax receipt.*S-00001.*Koura.*VAT 11%.*See you soon\./)
    assert.equal(await shelf(), before - 2); await dialog.getByRole('link', { name: 'See the sale' }).click(); await page.waitForURL(/till\/sales\/[\w-]+$/); await page.getByRole('heading', { name: 'Sale S-00001', exact: true }).waitFor(); sale = page.url().split('/').at(-1)!; await shot('83-till-sale')
  })
  await check('a sale is put aside and taken up again; a customer pays their own price', async () => {
    await page.goto(`${BASE}/admin/till`); await scan(); await cart.getByRole('button', { name: 'Put aside' }).click(); await cart.getByText('Scan a barcode or choose an item.').waitFor(); await cart.getByRole('button', { name: '1 items' }).click(); await cart.getByRole('button', { name: /^Edit: Koura/ }).waitFor()
    await cart.getByRole('button', { name: 'Add a customer' }).click(); await dialog.getByLabel('Customer', { exact: true }).fill('nazih'); await dialog.getByRole('button', { name: /Em Nazih Restaurant/ }).click(); await closed(); const theirs = each - Math.round(each / 10); await cart.locator('.totals').getByText(money(theirs)).first().waitFor()
    await cart.getByRole('button', { name: 'Pay', exact: true }).click(); await dialog.getByRole('button', { name: 'Card', exact: true }).click(); await dialog.getByText('Exact. No change.').waitFor(); await press('Finish the sale'); await dialog.getByRole('heading', { name: 'Sale S-00002 is saved' }).waitFor(); await press('Next sale'); await closed()
  })
  await check('someone who may only sell needs a manager’s PIN for a discount', async () => {
    const [me] = await sql(`SELECT u.id, u.role::text AS role, u."staffRoleId" AS own FROM "User" u JOIN "PosShift" s ON s."cashierId" = u.id LIMIT 1`), [other] = await sql(`SELECT id, role::text AS role, "staffRoleId" AS own FROM "User" WHERE email LIKE 'maya%'`), put = (u: any) => sql(`UPDATE "User" SET role = '${u.role}', "staffRoleId" = ${u.own ? `'${u.own}'` : 'NULL'} WHERE id = '${u.id}'`)
    await sql(`INSERT INTO "StaffRole" ("id", "name", "permissions", "updatedAt") VALUES ('only-sells', 'Only sells', ARRAY['pos.sell'], now())`); await sql(`INSERT INTO "PosManagerPin" ("userId", "pinHash", "updatedAt") SELECT '${other.id}', "pinHash", now() FROM "PosManagerPin" WHERE "userId" = '${me.id}'`)
    try {
      await put({ ...other, role: 'MANAGER', own: null }); await put({ ...me, role: 'SUPPORT', own: 'only-sells' })
      await page.goto(`${BASE}/admin/till/setup`); await page.getByRole('heading', { name: 'You can’t open this page' }).waitFor(); await page.goto(`${BASE}/admin/till`); await scan(); await cart.getByRole('button', { name: 'Discount', exact: true }).click(); await dialog.getByLabel('% off').fill('5'); await press('Save'); await closed()
      await cart.getByRole('button', { name: 'Pay', exact: true }).click(); await press('Finish the sale'); const ask = dialog.filter({ hasText: 'A manager has to allow this' }); await ask.waitFor(); await ask.getByText(`${money(Math.round(each * 5 / 100))} is taken off this sale.`).waitFor(); await ask.getByLabel('PIN').fill('4826'); await shot('84-till-approve'); await ask.getByRole('button', { name: 'Allow' }).click(); await dialog.getByRole('heading', { name: 'Sale S-00003 is saved' }).waitFor()
      assert.equal((await sql(`SELECT "approvedById" AS by FROM "Order" WHERE "orderNumber" = 'S-00003'`))[0].by, other.id)
    } finally { await put(me); await put(other); await sql(`DELETE FROM "StaffRole" WHERE id = 'only-sells'`) }
  })
  await check('something comes back: the money, the shelf and the receipt', async () => {
    const before = await shelf(); await page.goto(`${BASE}/admin/till/sales?q=1`); await page.getByRole('link', { name: 'S-00001' }).click(); await page.getByRole('button', { name: 'Return', exact: true }).click(); await dialog.getByLabel(/^Going back: Koura/).fill('1'); await dialog.getByLabel('Reason').fill('Leaking'); await dialog.getByText(`To give back: ${money(each)}`).waitFor(); await shot('85-till-return'); await press('Save the return'); await closed()
    await page.getByRole('row').filter({ hasText: 'R-00001' }).filter({ hasText: 'Leaking' }).waitFor(); assert.equal(await shelf(), before + 1)
  })
  await check('cash goes to the bank, the till is counted and closed, and the books agree', async () => {
    await page.goto(`${BASE}/admin/till`); await page.getByRole('button', { name: 'Cash in or out' }).click(); await dialog.getByLabel('What it is').selectOption({ label: 'Out to the bank' }); await dialog.getByLabel('Amount').fill('50'); await dialog.getByLabel('Reason').fill('Deposit'); await press('Save'); await closed()
    await page.getByRole('link', { name: 'Close the till' }).click(); await page.waitForURL(/till\/shifts\/[\w-]+$/); await page.getByRole('heading', { name: 'Shift SH-00001' }).waitFor(); shift = page.url().split('/').at(-1)!; await page.getByText('Should hold').waitFor(); await shot('86-shift')
    const [{ usd, lbp }] = await sql(`SELECT (SELECT "openingUsd" FROM "PosShift")::int + (SELECT COALESCE(sum(amount), 0) FROM "TillPayment" WHERE method = 'CASH')::int + (SELECT sum(amount) FROM "PosCashMovement")::int AS usd, (SELECT "openingLbp" FROM "PosShift")::int + (SELECT COALESCE(sum(lbp), 0) FROM "TillPayment")::int AS lbp`)
    await page.getByRole('button', { name: 'Close the till' }).click(); await dialog.getByLabel('Cash in dollars').fill(((usd - 50) / 100).toFixed(2)); await dialog.getByLabel('Cash in pounds').fill(String(lbp)); await press('Close the till'); await closed(); await page.getByText('$0.50 short.').waitFor(); await shot('87-shift-closed')
    await page.goto(`${BASE}/admin/till/shifts`); await page.getByRole('row').filter({ hasText: 'SH-00001' }).filter({ hasText: '-$0.50' }).waitFor(); await page.goto(`${BASE}/admin/till/sales`); await page.getByRole('row').filter({ hasText: 'S-00003' }).waitFor(); await shot('88-till-sales')
    await page.goto(`${BASE}/admin/books`); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').filter({ hasText: /New entries: \d+/ }).waitFor()
    const [t] = await sql(`SELECT (SELECT sum(l.debit - l.credit)::int FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" JOIN "LedgerAccount" a ON a.id = l."accountId" WHERE e.source LIKE 'till_%' AND a."systemKey" = 'tax') AS tax, (SELECT sum("vatAmount") FROM "ReturnRequest")::int - (SELECT sum("taxTotal") FROM "Order")::int AS vat, (SELECT count(*)::int FROM "JournalEntry" WHERE source LIKE 'till_%') AS n`); assert.deepEqual([t.tax, t.n], [t.vat, 6])
  })
  await check('home shows what was sold, day by day and as a table, and the bar makes something new and finds a page', async () => {
    await page.goto(`${BASE}/admin`); const chart = page.locator('.chart-days > button'); await chart.last().waitFor(); assert.equal(await chart.count(), 30); await chart.last().hover(); await page.locator('.chart-tip').filter({ hasText: 'Till' }).filter({ hasText: 'Invoices' }).waitFor(); await shot('89-home')
    const [{ till, invoices }] = await sql(`SELECT (SELECT sum("grandTotal")::int FROM "Order") AS till, (SELECT COALESCE(sum(total), 0)::int FROM "CustomerInvoice" WHERE "voidedAt" IS NULL AND "issuedOn" > now() - interval '30 days') AS invoices`)
    await page.locator('.chart-total').filter({ hasText: `$${((till + invoices) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}` }).waitFor()
    await page.getByRole('button', { name: 'Show as a table' }).click(); await page.getByRole('columnheader', { name: 'Invoices' }).waitFor()
    await page.getByRole('button', { name: 'New', exact: true }).click(); await page.getByRole('link', { name: 'New invoice' }).click(); await page.waitForURL('**/admin/invoices/new')
    await page.keyboard.press('Control+k'); await page.getByRole('dialog').getByRole('textbox').fill('stock'); await page.keyboard.press('ArrowDown'); const second = page.getByRole('dialog').locator('a[data-on]'), to = await second.getAttribute('href'); await page.keyboard.press('Enter'); await page.waitForURL(BASE + to)
    // A choice in a list's filters answers at once.
    await page.goto(`${BASE}/admin/customers`); await page.getByLabel('Status').selectOption('off'); await page.waitForURL(/state=off/)
  })
  const [{ id: register }] = await sql('SELECT id FROM "PosRegister"'); assert.ok(customer)
  return { sale, shift, register, pages: { tillSale: `/admin/till/sales/${sale}`, tillShift: `/admin/till/shifts/${shift}` } }
}
