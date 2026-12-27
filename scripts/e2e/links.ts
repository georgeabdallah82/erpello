import assert from 'node:assert/strict'
import type { FakeGateway } from '../lib/fake-gateway'

// Private links and paying by card, as the owner of company A after the orders; and as a customer and a driver who never sign in.
export const LINK_PAGES = ['/admin/settings/online-payment']
type Kit = { BASE: string; page: any; browser: any; bank: FakeGateway; password: string; customer: string; driver: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void>; shotOf: (page: any, name: string) => Promise<void>; sql: (query: string) => Promise<any[]> }
export async function linkChecks({ BASE, page, browser, bank, password, customer, driver, check, shot, shotOf, sql }: Kit) {
  const dialog = page.getByRole('dialog'), press = (name: string) => dialog.getByRole('button', { name, exact: true }).click(), make = async (path: string, data: object) => { const res = await page.request.post(`${BASE}/api/admin/${path}`, { data: { clientRef: crypto.randomUUID(), customerId: customer, anyway: true, ...data } }); assert.ok(res.ok(), `${path}: ${await res.text()}`); return (await res.json()).id as string }
  // Nobody signed in, on a phone.
  const outside = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), guest = await outside.newPage(), theirs = guest.getByRole('dialog'), problems: string[] = []
  guest.on('pageerror', (e: Error) => problems.push(e.message)); guest.on('console', (m: any) => { if (m.type() === 'error' && !/status of 40[49]/.test(m.text())) problems.push(m.text()) })
  const share = async () => { await page.getByRole('button', { name: /^Private link/ }).first().click(); const link = await dialog.getByLabel('Link').inputValue(); assert.match(link, new RegExp(`^${BASE}/l/[\\w-]{60,}$`)); return link }, fits = async () => assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page fits a phone')
  const [{ language }] = await sql(`SELECT "language" FROM "Customer" WHERE id = '${customer}'`); await sql(`UPDATE "Customer" SET "language" = 'en' WHERE id = '${customer}'`)
  const invoice = await make('invoices', { lines: [{ description: 'Shelf fitting', quantity: 1, unitPrice: 4500 }], total: 4500 }), quote = await make('orders', { kind: 'QUOTE', lines: [{ description: 'Shelf fitting', quantity: 2, unitPrice: 4500 }], total: 9000 })
  let link = ''

  await check('online payment is set up with an account the gateway accepts, after the owner confirms it is them', async () => {
    await page.goto(`${BASE}/admin/settings/online-payment`); await page.getByLabel('Merchant ID').fill('SHOP1'); await page.getByLabel('Name on the card page').fill('The shop'); await page.getByLabel('API password').fill('not-it'); await page.getByLabel(/^Let customers pay by card/).check()
    const save = async () => { await page.getByRole('button', { name: 'Save', exact: true }).click(); const done = page.getByRole('status').or(page.getByRole('alert')).or(dialog); await done.first().waitFor(); if (await dialog.count()) { await dialog.getByLabel('Password or code').fill(password); await press('Continue'); await dialog.waitFor({ state: 'detached' }) } }
    await save(); await page.getByRole('alert').filter({ hasText: 'didn’t accept' }).waitFor(); assert.equal((await sql('SELECT 1 AS ok FROM "PaymentGateway"')).length, 0)
    await page.getByLabel('API password').fill('gateway-password'); await page.getByLabel('Notification secret').fill('from-the-bank'); await save(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor(); await page.reload(); await page.getByRole('heading', { name: /Online payment\s*On/ }).waitFor(); assert.equal(await page.getByLabel('API password').inputValue(), ''); await shot('a0-online-payment')
    assert.doesNotMatch(await page.content(), /gateway-password|from-the-bank/); const [row] = await sql('SELECT * FROM "PaymentGateway"'); assert.doesNotMatch(JSON.stringify(row), /gateway-password|from-the-bank/)
  })
  await check('a customer opens their invoice from its link and pays it by card on the bank’s own page', async () => {
    await page.goto(`${BASE}/admin/invoices/${invoice}`); link = await share(); await shot('a1-share'); await guest.goto(link); await guest.getByRole('button', { name: 'Pay $45.00 by card' }).waitFor(); await guest.getByText('Shelf fitting').waitFor(); assert.ok(await guest.locator('.paper img').evaluate((i: any) => i.decode().then(() => i.naturalWidth > 0)), 'the logo'); await fits(); await shotOf(guest, 'a2-invoice-link')
    const pay = async (press: string) => { await guest.getByRole('button', { name: 'Pay $45.00 by card' }).click(); await guest.getByRole('heading', { name: 'Secure page' }).waitFor(); await guest.getByText('USD 45.00').waitFor(); await guest.getByRole('link', { name: press }).click() }
    await pay('Refuse'); await guest.getByRole('status').filter({ hasText: 'didn’t go through' }).waitFor(); await pay('Pay'); await guest.getByRole('status').filter({ hasText: 'We received your payment of $45.00' }).waitFor(); await guest.getByText('Paid. Thank you.').waitFor(); assert.equal(await guest.getByRole('button', { name: /by card/ }).count(), 0); await shotOf(guest, 'a3-paid')
    await page.reload(); await page.locator('.title').getByText('Paid', { exact: true }).waitFor(); await page.locator('#online').getByText('Didn’t go through').waitFor(); await page.locator('#payments').getByText('Card').waitFor(); await page.locator('.record-side').getByText('Paid by card from the private link').waitFor(); await shot('a4-invoice-paid')
    const [o] = [...bank.orders.values()].slice(-1); assert.match(o.notify!, new RegExp(`^${BASE}/api/pay/areeba/`)); assert.equal((await fetch(o.notify!, { method: 'POST', body: '{}', headers: { 'x-notification-secret': 'guess' } })).status, 401); assert.equal((await fetch(o.notify!, { method: 'POST', body: JSON.stringify({ order: { id: [...bank.orders.keys()].at(-1) } }), headers: { 'x-notification-secret': 'from-the-bank' } })).status, 200); assert.equal((await sql(`SELECT count(*)::int AS n FROM "CustomerAccountEntry" WHERE "invoiceId" = '${invoice}' AND "type" = 'PAYMENT'`))[0].n, 1)
  })
  await check('a link that is turned off, replaced or changed opens nothing', async () => {
    const dead = async (url: string) => { await guest.goto(url); await guest.getByRole('heading', { name: 'This link doesn’t open' }).waitFor(); assert.doesNotMatch(await guest.content(), /Shelf fitting|INV-/) }
    await page.reload(); await share(); await press('Turn off'); await dialog.getByText('The link is turned off').waitFor(); await dead(link); await press('Turn on'); await dialog.getByLabel('Link').waitFor(); await guest.goto(link); await guest.getByText('Shelf fitting').waitFor()
    await press('New link'); await press('Make a new link'); await page.waitForFunction((old: string) => { const i = document.querySelector<HTMLInputElement>('#share-url'); return !!i && i.value !== old }, link); await dead(link); link = await dialog.getByLabel('Link').inputValue(); await guest.goto(link); await guest.getByText('Shelf fitting').waitFor(); await press('Close')
    await dead(link.slice(0, -1) + (link.endsWith('A') ? 'B' : 'A')); await dead(`${BASE}/l/anything`)
    // What the link is not for, and Erpello's own pages, stay closed to whoever has it.
    for (const path of ['/admin', `/admin/invoices/${invoice}`]) { await guest.goto(BASE + path); assert.match(guest.url(), /\/admin\/login/) }
  })
  await check('a customer accepts a quote from its link, and staff see who did', async () => {
    await page.goto(`${BASE}/admin/quotes/${quote}`); await guest.goto(await share()); await guest.getByRole('button', { name: 'Accept the quote' }).click(); await theirs.getByLabel('Your name').fill('Nabil H'); await shotOf(guest, 'a5-quote-link'); await theirs.getByRole('button', { name: 'Accept the quote' }).click(); await guest.getByText('You accepted this quote').waitFor(); await fits()
    await page.reload(); await page.getByText('Accepted on the private link by Nabil H.').waitFor(); await page.locator('.shortcuts').getByRole('link', { name: /Order/ }).click(); await page.locator('.title').getByText('Draft').waitFor()
  })
  await check('a driver sees what they carry and says it arrived; the cash waits for the office', async () => {
    const order = await make('orders', { kind: 'ORDER', confirm: true, address: 'Sea road 9', lines: [{ description: 'Shelf boards', quantity: 4, unitPrice: 1000 }], total: 4000 }), [{ id }] = await sql(`SELECT id FROM "SalesOrderLine" WHERE "orderId" = '${order}'`), delivery = await make('deliveries', { orderId: order, driverId: driver, lines: [{ id, quantity: 4 }] })
    await page.goto(`${BASE}/admin/drivers`); await guest.goto(await share()); await guest.getByRole('heading', { name: /^Deliveries for / }).waitFor(); await guest.getByText('Sea road 9').waitFor(); await fits(); await shotOf(guest, 'a6-driver-link'); await guest.getByRole('button', { name: /^Delivered/ }).click(); await theirs.getByLabel('Cash you took, in dollars').fill('40'); await theirs.getByRole('button', { name: 'Delivered', exact: true }).click(); await guest.getByText('To deliver now: 0').waitFor()
    await page.goto(`${BASE}/admin/deliveries/${delivery}`); await page.getByText('The driver says they took $40.00 in cash').waitFor(); await shot('a7-driver-cash'); await page.locator('.shortcuts').getByRole('link', { name: /^INV-/ }).click(); await page.locator('.title').getByText('To pay').or(page.locator('.title').getByText('Not paid')).or(page.locator('.title').getByText('Open')).first().waitFor()
  })
  await sql(`UPDATE "Customer" SET "language" = '${language}' WHERE id = '${customer}'`)
  await outside.close(); assert.deepEqual(problems, [])
  return { invoice, quote }
}
