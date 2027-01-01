import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { closeControl, control } from '@/lib/control/db'
import { seal } from '@/lib/seal'
import { timeStep, totpAt } from '@/lib/two-step'
import { admin, stamp, urlOf } from '../lib/test-databases'
import { operatorChecks } from './operator'
import { readTable } from '@/lib/table-file'
import { PRODUCT_PAGES, productChecks } from './products'
import { BATCH_PAGES, batchChecks } from './batches'
import { BUYING_PAGES, buyingChecks } from './buying'
import { BOOKS_PAGES, booksChecks, nightJobChecks } from './books'
import { BILL_PAGES, billChecks } from './bills'
import { landedChecks } from './landed'
import { codeChecks } from './item-codes'
import { measureChecks } from './measures'
import { packChecks } from './packs'
import { priceChecks } from './supplier-prices'
import { CUSTOMER_PAGES, customerChecks } from './customers'
import { INVOICE_PAGES, invoiceChecks } from './invoices'
import { fakeGateway } from '../lib/fake-gateway'
import { LINK_PAGES, linkChecks } from './links'
import { ORDER_PAGES, orderChecks } from './orders'
import { TILL_PAGES, tillChecks } from './till'
import { CODE_PAGES, tillCodeChecks } from './till-codes'
import { counterChecks } from './counter'
import { MORE_PAGES, tillMoreChecks } from './till-more'
import { SERIAL_PAGES, serialChecks } from './serials'
import { LIST_PAGES, listChecks } from './lists'
import { REPORT_PAGES, reportChecks } from './reports'
import { VALUE_PAGES, valueChecks } from './stock-value'
import { STOCK_PAGES, stockChecks } from './stock'

// Drives the built Worker the way people use it: two companies, a real browser, a real PostgreSQL. Run
// `npm run build:cloudflare` first.   TEST_DATABASE_URL=postgresql://... npm run e2e   (SHOTS=folder saves pictures)
const { chromium } = createRequire(import.meta.url)('playwright')
const PORT = 8799, BASE = `http://localhost:${PORT}`, SHOTS = process.env.SHOTS
const names = ['control', 'a', 'b', 'c'].map(n => `${stamp}_${n}`)
process.env.CONTROL_DATABASE_URL = urlOf(names[0])
process.env.DATA_ENCRYPTION_KEY = 'e2e-data-key-0123456789abcdefghijkl'
process.env.AUTH_SECRET = 'e2e-auth-secret-0123456789abcdefghijkl'
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const A = { slug: 'cedar', name: 'Cedar Trading', owner: 'Rana Khoury', email: 'rana@cedar.example' }, B = { slug: 'jasmine', name: 'Jasmine Foods', owner: 'Omar Haddad', email: 'omar@jasmine.example' }
const PASSWORD = 'quiet-olive-harbour'

let passed = 0
async function check(name: string, work: () => Promise<unknown>) { await work(); passed++; console.log(`ok  ${name}`) }

function addCompany(c: typeof A, database: string): string {
  const { status, stdout, stderr } = spawnSync('npx', ['tsx', 'scripts/company.ts', 'add', '--slug', c.slug, '--name', c.name, '--owner-name', c.owner, '--owner-email', c.email], { encoding: 'utf8', env: { ...process.env, NEW_COMPANY_DATABASE_URL: urlOf(database), APP_URL: BASE } })
  assert.equal(status, 0, stderr)
  return stdout.match(/\/join\/([\w-]+)/)![1]
}

// A person without a browser: keeps cookies and sends requests as a page would.
class Person {
  cookies = new Map<string, string>(); secret = ''; step = 0; backup: string[] = []
  constructor(readonly email: string) {}
  async send(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(BASE + path, { method, redirect: 'manual', headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...(method === 'GET' ? {} : { origin: BASE, 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : body instanceof Uint8Array ? body as any : JSON.stringify(body) })
    for (const line of res.headers.getSetCookie()) { const [, k, v] = line.match(/^([^=]+)=([^;]*)/)!; if (v && !/Max-Age=0|1970/.test(line)) this.cookies.set(k, v); else this.cookies.delete(k) }
    const text = await res.text()
    let data: any = {}; try { data = JSON.parse(text) } catch {}
    return { status: res.status, text, data, location: res.headers.get('location'), headers: res.headers }
  }
  async ok(path: string, method = 'GET', body?: unknown) { const res = await this.send(path, method, body); assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${res.text.slice(0, 200)}`); return res }
  // Each code works once, so a second one in the same half minute is the next step's (accepted one step early).
  async code() { this.step = Math.max(timeStep(Date.now()), this.step + 1); return totpAt(this.secret, this.step) }
  async join(token: string, password = PASSWORD) { return this.send('/api/admin/join', 'POST', { token, password }) }
  async signIn(password = PASSWORD) {
    const { data } = await this.ok('/api/admin/login', 'POST', { email: this.email, password })
    if (data.next === 'enroll') { this.secret = (await this.ok('/api/admin/login/enroll', 'POST', { start: true })).data.secret; const { data } = await this.ok('/api/admin/login/enroll', 'POST', { code: await this.code() }); this.backup = data.backupCodes; return data }
    // Out of app codes for this minute: a backup code, as someone without their phone would.
    const code = this.step > timeStep(Date.now()) ? this.backup.pop()! : await this.code()
    return (await this.ok('/api/admin/login/code', 'POST', { code })).data
  }
  async confirm() { await this.ok('/api/admin/reauth', 'POST', { answer: PASSWORD }) }
}

async function main() {
  for (const name of names) await admin(`CREATE DATABASE ${name}`)
  const joinA = addCompany(A, names[1]), joinB = addCompany(B, names[2])
  const bank = await fakeGateway({ SHOP1: 'gateway-password' }); process.env.AREEBA_URL = bank.url
  const vars = ['CONTROL_DATABASE_URL', 'DATA_ENCRYPTION_KEY', 'AUTH_SECRET', 'AREEBA_URL'].flatMap(k => ['--var', `${k}:${process.env[k]}`])
  const worker = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', 'localhost', '--persist-to', `.wrangler/e2e-${stamp}`, '--show-interactive-dev-session=false', '--test-scheduled', '--var', 'BUILD_COMMIT:e2etest00', ...vars], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''; worker.stdout.on('data', d => { log += d }); worker.stderr.on('data', d => { log += d })
  const browser = await chromium.launch()
  try {
    for (let i = 0; ; i++) { if (await fetch(`${BASE}/api/health`).then(r => r.ok, () => false)) break; if (i > 120) throw new Error(`The Worker did not start:\n${log.slice(-3000)}`); await new Promise(r => setTimeout(r, 500)) }
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1, locale: 'en-GB' }), page = await context.newPage()
    // The refusals these checks cause on purpose (400, 401, 403) are not problems.
    const problems: string[] = []
    page.on('pageerror', (e: Error) => problems.push(`error on ${page.url()}: ${e.message}`))
    page.on('console', (m: any) => { if (m.type() === 'error' && !/status of 40[013]/.test(m.text())) problems.push(`console on ${page.url()}: ${m.text()}`) })
    const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
    const rana = new Person(A.email), omar = new Person(B.email)

    await check('the owner joins from the link, sets up 2-step login, and gets in', async () => {
      await page.goto(`${BASE}/admin`); await page.waitForURL('**/admin/login'); await shot('01-sign-in')
      await page.goto(`${BASE}/join/${joinA}`)
      await page.getByRole('heading', { name: `Join ${A.name}` }).waitFor()
      await page.getByLabel('New password').fill('short'); await page.getByRole('button', { name: 'Join' }).click()
      await page.getByRole('alert').filter({ hasText: 'at least 12' }).waitFor()
      await page.getByLabel('New password').fill(PASSWORD); await page.getByRole('button', { name: 'Join' }).click()
      await page.getByRole('link', { name: 'Go to sign in' }).click()
      await page.getByLabel('Email').fill(A.email); await page.getByLabel('Password').fill('wrong-password'); await page.getByRole('button', { name: 'Sign in' }).click()
      await page.getByRole('alert').filter({ hasText: 'not right' }).waitFor()
      await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click()
      rana.secret = (await page.getByTestId('totp-key').textContent())!.trim(); await shot('02-two-step')
      await page.getByLabel('Code', { exact: true }).fill(await rana.code()); await page.getByRole('button', { name: 'Turn it on' }).click()
      await page.getByRole('heading', { name: 'Keep these backup codes' }).waitFor()
      await page.getByRole('button', { name: 'I have saved them' }).click()
      await page.getByRole('heading', { name: `Hello, ${A.owner}` }).waitFor(); await shot('03-home')
    })
    await check('company details and logo are saved and shown again', async () => {
      await page.locator('.rail [data-app=settings]').click()
      await page.getByLabel('VAT number').fill('123456-601'); await page.getByLabel('Phone').fill('+961 1 234 567'); await page.getByLabel('Address', { exact: true }).fill('Hamra Street, Beirut'); await page.getByLabel('Company name in Arabic').fill('شركة الأرز للتجارة')
      await page.getByRole('button', { name: 'Save' }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      await page.locator('input[type=file]').setInputFiles('brand/icons/app-icon-rounded-192.png')
      await page.getByRole('img', { name: 'Logo' }).waitFor()
      assert.ok(await page.getByRole('img', { name: 'Logo' }).evaluate((i: any) => i.decode().then(() => i.naturalWidth > 0)))
      await page.reload(); assert.equal(await page.getByLabel('VAT number').inputValue(), '123456-601'); await shot('04-company')
      await page.locator('input[type=file]').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload="x">') })
      await page.getByRole('alert').filter({ hasText: 'PNG, JPG or WebP' }).waitFor()
    })
    let supportLink = ''
    await check('adding a role and a person asks to confirm, then gives a one-use link', async () => {
      await page.getByRole('link', { name: 'Users and roles' }).click()
      await page.getByRole('tab', { name: 'Roles' }).click(); await page.getByRole('button', { name: 'Add a role' }).click()
      await page.getByLabel('Name').fill('Cashier'); await page.getByLabel('Sell at the POS: Change').check(); await page.getByLabel('Orders: Change', { exact: true }).check()
      assert.ok(await page.getByLabel('Orders: See', { exact: true }).isChecked(), 'changing includes seeing'); await shot('05-role')
      await page.getByRole('button', { name: 'Save' }).click()
      await page.getByLabel('Password or code').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByRole('heading', { name: 'Cashier' }).waitFor()
      await page.getByRole('tab', { name: 'People' }).click(); await page.getByRole('button', { name: 'Add a person' }).click()
      await page.getByLabel('Name').fill('Maya Saad'); await page.getByLabel('Email').fill('maya@cedar.example'); await page.getByLabel('Role', { exact: true }).selectOption({ label: 'Cashier' })
      await page.getByRole('button', { name: 'Add and make a link' }).click()
      supportLink = (await page.getByTestId('link').textContent())!.split('/join/')[1]
      await page.getByRole('button', { name: 'Close' }).click(); await page.getByText('Waiting to join').waitFor(); await shot('06-users')
    })
    const maya = new Person('maya@cedar.example')
    await check('that person joins, and can open only what the role allows', async () => {
      assert.equal((await maya.join(supportLink)).status, 200)
      assert.equal((await maya.join(supportLink)).status, 410, 'a link works once')
      await maya.signIn()
      assert.match((await maya.ok('/admin')).text, /Maya Saad/)
      for (const path of ['/admin/users', '/admin/activity', '/admin/settings', '/admin/health', '/admin/products/prices', '/admin/products/new', '/admin/products/import', ...STOCK_PAGES, ...BATCH_PAGES, ...BUYING_PAGES, ...BOOKS_PAGES, ...BILL_PAGES, ...VALUE_PAGES, ...CUSTOMER_PAGES, ...INVOICE_PAGES, ...REPORT_PAGES, '/admin/deliveries', '/admin/returns', '/admin/drivers', '/admin/till/setup', '/admin/till/screen', '/admin/settings/taxes', '/admin/settings/fees', '/admin/settings/discount-reasons', '/admin/settings/delivery-types', '/admin/bills/new', '/admin/purchase-orders/new', '/admin/transfers/new']) assert.match((await maya.send(path)).text, /<h1>You can’t open this page<\/h1>/, path)
      // This role may sell and take orders, and nothing around it.
      for (const path of ['/admin/orders', '/admin/orders/new', '/admin/quotes', '/admin/quotes/new', '/admin/till', '/admin/till/sales', '/admin/till/shifts']) assert.doesNotMatch((await maya.ok(path)).text, /<h1>You can’t open this page/, path)
      assert.equal((await maya.send('/api/admin/products', 'POST', {})).status, 403); for (const report of ['sales', 'customers', 'owed', 'stock', 'prices']) assert.equal((await maya.send(`/api/admin/reports/${report}`)).status, 403); for (const path of ['bills', 'supplier-payments', 'invoices', 'customer-payments', 'deliveries', 'drivers']) { assert.equal((await maya.send(`/api/admin/${path}`, 'POST', {})).status, 403); assert.equal((await maya.send(`/api/admin/${path}/x`, 'PATCH', {})).status, 403) } for (const path of ['taxes', 'fees', 'discount-reasons', 'delivery-types']) assert.equal((await maya.send(`/api/admin/lists/${path}`, 'POST', { name: 'Mine' })).status, 403, path); assert.equal((await maya.send('/api/admin/till/screen', 'PUT', {})).status, 403); for (const path of ['registers', 'rate', 'pin']) assert.equal((await maya.send(`/api/admin/till/${path}`, 'POST', {})).status, 403, path); assert.equal((await maya.send('/api/admin/products/import', 'POST', {})).status, 403); assert.equal((await maya.send('/api/admin/products/export')).status, 403); assert.equal((await maya.send('/api/admin/stock-value/export')).status, 403)
      assert.equal((await maya.send('/api/admin/company', 'PATCH', { name: 'X', country: 'LB', timeZone: 'Asia/Beirut' })).status, 403)
      assert.equal((await maya.send('/api/admin/users', 'POST', { name: 'X', email: 'x@x.example', role: 'SUPER_ADMIN' })).status, 403)
    })
    const products = await productChecks({ BASE, page, check, shot, sql: query => admin(query, urlOf(names[1])) })
    const stock = await stockChecks({ BASE, page, password: PASSWORD, product: products.id, check, shot, sql: query => admin(query, urlOf(names[1])) }), batches = await batchChecks({ BASE, page, check, shot, sql: query => admin(query, urlOf(names[1])) }), buying = await buyingChecks({ BASE, page, check, shot, sql: query => admin(query, urlOf(names[1])) }), ONE: Record<string, string> = { product: products.path, ...stock.pages, ...buying.pages }
    await booksChecks({ BASE, page, check, shot, order: buying.order, sql: query => admin(query, urlOf(names[1])) })
    const bills = await billChecks({ BASE, page, password: PASSWORD, order: buying.order, supplier: buying.supplier, check, shot, sql: query => admin(query, urlOf(names[1])) }); Object.assign(ONE, bills.pages)
    await valueChecks({ BASE, page, product: products.path, order: buying.order, check, shot, sql: query => admin(query, urlOf(names[1])) })
    const landed = await landedChecks({ BASE, page, order: buying.order, check, shot, sql: query => admin(query, urlOf(names[1])) }); ONE.landedBill = landed.landedBill
    Object.assign(ONE, await packChecks({ BASE, page, product: products.path, check, shot }))
    Object.assign(ONE, await measureChecks({ BASE, page, check, shot }))
    await codeChecks({ BASE, page, product: products.path, check, shot })
    Object.assign(ONE, await priceChecks({ BASE, page, product: products.path, supplier: buying.supplier, check, shot }))
    const customers = await customerChecks({ BASE, page, product: products.path, check, shot }); Object.assign(ONE, customers.pages)
    const invoices = await invoiceChecks({ BASE, page, password: PASSWORD, customer: customers.customer, check, shot, sql: query => admin(query, urlOf(names[1])) }); Object.assign(ONE, invoices.pages)
    const orders = await orderChecks({ BASE, page, customer: customers.customer, check, shot, sql: query => admin(query, urlOf(names[1])) }); Object.assign(ONE, orders.pages)
    const linked = await linkChecks({ BASE, page, browser, bank, password: PASSWORD, customer: customers.customer, driver: orders.driver, check, shot, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }, sql: query => admin(query, urlOf(names[1])) })
    const till = await tillChecks({ BASE, page, password: PASSWORD, customer: customers.customer, check, shot, sql: query => admin(query, urlOf(names[1])) }); Object.assign(ONE, till.pages)
    Object.assign(ONE, await tillCodeChecks({ BASE, page, browser, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }, sql: query => admin(query, urlOf(names[1])) }))
    await counterChecks({ BASE, page, browser, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }, sql: query => admin(query, urlOf(names[1])) })
    Object.assign(ONE, await tillMoreChecks({ BASE, page, browser, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }, sql: query => admin(query, urlOf(names[1])) }))
    Object.assign(ONE, await serialChecks({ BASE, page, browser, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }, sql: query => admin(query, urlOf(names[1])) }))
    Object.assign(ONE, await listChecks({ BASE, page, browser, customer: customers.customer, product: products.path, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) }, sql: query => admin(query, urlOf(names[1])) }))
    await reportChecks({ BASE, page, browser, check, shotOf: async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }) } })
    const PAGES = ['/admin', '/admin/profile', '/admin/settings', '/admin/users', '/admin/activity', '/admin/health', ...PRODUCT_PAGES, ...STOCK_PAGES, ...BATCH_PAGES, ...BUYING_PAGES, ...BOOKS_PAGES, ...BILL_PAGES, ...VALUE_PAGES, ...CUSTOMER_PAGES, ...INVOICE_PAGES, ...ORDER_PAGES, ...LINK_PAGES, ...TILL_PAGES, ...CODE_PAGES, ...MORE_PAGES, ...SERIAL_PAGES, ...REPORT_PAGES, ...LIST_PAGES, '/admin/bills/new', '/admin/purchase-orders/new', landed.landedNew]
    await check('every page fits a phone and a computer, in English and in Arabic, right to left', async () => {
      const wide: string[] = []
      for (const lang of ['en', 'ar']) {
        await context.addCookies([{ name: 'erpello_lang', value: lang, url: BASE }])
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 860 })
          for (const path of [...PAGES, ...Object.values(ONE)]) {
            assert.equal((await page.goto(BASE + path)).status(), 200, path); await page.locator('h1').waitFor()
            assert.equal(await page.locator('html').getAttribute('dir'), lang === 'ar' ? 'rtl' : 'ltr')
            const over = await page.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
            if (over > 0) wide.push(`${path} ${lang} ${width}: ${over}px too wide`)
            if (lang === 'ar' || width === 390) await shot(`${lang}-${width}${Object.keys(ONE).filter(k => ONE[k] === path).map(k => `-${k}`)[0] ?? path.replace(/[^\w-]+/g, '-')}`)
          }
        }
      }
      assert.deepEqual(wide, [])
      await page.getByRole('button', { name: 'القائمة', exact: true }).click(); await page.getByRole('link', { name: 'الرئيسية' }).first().waitFor(); await shot('ar-390-menu')
      await context.addCookies([{ name: 'erpello_lang', value: 'en', url: BASE }]); await page.setViewportSize({ width: 1280, height: 860 })
    })
    await check('no error in the browser on any page', async () => {
      // Refused on purpose (409): a name and a code already taken, an import after someone else's change, more sent than there is, a count of what changed meanwhile, a batch bigger than the shelf, paying more than is owed, a customer whose phone another one has, and an invoice, an order, a delivery and another order over the customer's limit. Exactly those.
      const taken = problems.filter(p => /status of 409/.test(p))
      assert.deepEqual(taken.map(p => p.match(/admin\/([\w/]+)/)![1].replace(/\/(?!import)[\w-]+$/, '')), ['categories', 'products', 'products/import', 'transfers', 'stock', 'batches', 'payables', 'customers', 'invoices', 'orders', 'orders', 'orders', 'settings']); assert.deepEqual(problems.filter(p => !taken.includes(p)), [])
    })

    // ---- One company against the other ----
    const logoA: string = (await admin('SELECT "logoFile" AS f FROM "CompanyProfile"', urlOf(names[1])))[0].f
    const [{ id: ranaId }] = await admin(`SELECT id FROM "User" WHERE email = '${A.email}'`, urlOf(names[1]))
    const companyId = async (slug: string) => (await control('SELECT id FROM company WHERE slug = $1', [slug]))[0].id as string
    const [idA, idB] = [await companyId('cedar'), await companyId('jasmine')]
    await check('company B, signed in, finds nothing of company A: pages, records, files, exports or switching', async () => {
      await omar.join(joinB); await omar.signIn(); await omar.confirm()
      for (const path of [...PAGES, `/admin/activity?who=${ranaId}`, `/admin?company=${idA}`]) {
        // B's own first purchase order will be PO-00001, and its settings say so. A's is far past that.
        const shown = (await omar.ok(path)).text, text = path === '/admin/settings/papers' ? shown.replaceAll('PO-00001', '') : shown
        for (const secret of [A.name, 'FX-26', 'FP-1', 'Fadi', 'ours until paid', 'Rana', 'Maya', 'cedar', '123456-601', 'Hamra', 'Cashier', 'Koura', 'Pantry', 'Harvest', 'Dora', 'TR-0', 'ST-0', 'LOT-', 'PO-0', 'GR-0', 'Bekaa', 'Samir', 'BILL-', 'CHQ-9', 'Nazih', 'Albergo', ranaId, idA, logoA]) assert.ok(path.includes(secret) /* he typed it himself */ || !text.includes(secret), `${path} shows ${secret}`)
        assert.match(text, /Jasmine Foods/)
      }
      for (const path of [logoA, `companies/${idA}/${logoA}`, `../${idA}/${logoA}`, `..%2F${idA}%2F${logoA}`]) assert.ok([404, 400].includes((await omar.send(`/api/files/${path}`)).status), path)
      assert.equal((await omar.send('/api/admin/users', 'PATCH', { id: ranaId, isActive: false })).status, 404)
      assert.equal((await omar.send('/api/admin/users/link', 'POST', { id: ranaId, kind: 'reset' })).status, 404)
      assert.equal((await omar.send('/api/admin/companies', 'POST', { id: idA })).status, 403)
      assert.equal((await omar.send('/api/admin/login/company', 'POST', { id: idA })).status, 401)
      // Products: page, photo, and every way to change one.
      assert.equal((await omar.send(products.path)).status, 404); assert.ok(!(await omar.send(products.path)).text.includes('Koura'))
      for (const path of Object.values(ONE)) assert.equal((await omar.send(path)).status, 404, path)
      assert.equal((await omar.send(`/api/files/${products.photo}`)).status, 404)
      // Salespeople, promotions and points: nothing of A's can be changed, credited or handed over.
      const [[aSeller], [aPromo], [aSale]] = await Promise.all(['SELECT id FROM "Salesperson" LIMIT 1', 'SELECT id FROM "Promotion" LIMIT 1', `SELECT id FROM "Order" WHERE channel = 'pos' LIMIT 1`].map(q => admin(q, urlOf(names[1]))))
      for (const [path, method, body] of [['salespeople', 'PATCH', { id: aSeller.id, name: 'Taken' }], ['salespeople/credit', 'PATCH', { orderId: aSale.id, salespersonId: null }], ['salespeople/handover', 'POST', { from: aSeller.id, to: 'another' }], ['promotions', 'PATCH', { id: aPromo.id, name: 'Taken', kind: 'PERCENT', percent: 5, everything: true }], ['promotions', 'POST', { name: 'Theirs', kind: 'PERCENT', percent: 5, products: [products.id] }], ['points', 'POST', { customerId: ONE.pointsCustomer.split('/').at(-1), clientRef: 'from-another', points: 5, reason: 'not theirs' }]] as const) assert.equal((await omar.send(`/api/admin/${path}`, method, body)).status, 404, path)
      // Reports: kept to A's customer or product they are empty, and so are the files.
      for (const path of [`sales?by=document&customer=${customers.customer}`, `sales?by=customer&product=${products.id}`, 'customers?q=nazih', 'owed?q=nazih&view=invoice', 'stock?q=koura', 'prices?q=koura']) { const page = await omar.ok(`/admin/reports/${path}`), file = await omar.ok(`/api/admin/reports/${path}`); assert.doesNotMatch(page.text, /<tfoot|Nazih|Koura/, path); assert.ok(file) }
      // Serial numbers, debit notes and printed documents: nothing of A's can be added to, taken off, moved or renumbered.
      const aSerial = ONE.serial.split('/').at(-1), aPhone = (await admin(`SELECT "productId" AS id FROM "SerialNumber" WHERE id = '${aSerial}'`, urlOf(names[1])))[0].id, aNumbers = async () => admin(`SELECT code, status, "inventoryId" FROM "SerialNumber" ORDER BY code`, urlOf(names[1])), numbersBefore = await aNumbers()
      for (const [path, method, body, status] of [['serials', 'PATCH', { id: aSerial, reason: 'not theirs', stock: true }, 404], ['serials', 'DELETE', { id: aSerial }, 404], [`bills/${ONE.debitedBill.split('/').at(-1)}`, 'PATCH', { action: 'debit', clientRef: 'from-another', amount: 1, reason: 'not theirs' }, 404]] as const) assert.equal((await omar.send(`/api/admin/${path}`, method, body)).status, status, `${method} ${path}`)
      assert.ok((await omar.send('/api/admin/serials', 'POST', { productId: aPhone, variantId: null, locationId: stock.location, codes: ['THEIRS'] })).status >= 400); assert.deepEqual((await omar.ok(`/api/admin/stock/serials?product=${aPhone}&variant=&location=${stock.location}`)).data.codes, []); assert.deepEqual(await aNumbers(), numbersBefore)
      const [transferId, takeId] = [stock.transfer, stock.take].map(p => p.split('/').at(-1)), item = { productId: products.id, locationId: stock.location }
      assert.deepEqual((await omar.ok(`/api/admin/stock/find?q=koura&location=${stock.location}`)).data.items, []); assert.deepEqual((await omar.ok(`/api/admin/labels?product=${products.id}`)).data.items, []); assert.deepEqual((await omar.ok(`/api/admin/labels?location=${stock.location}`)).data.items, []); assert.equal((await omar.send(`/api/admin/stock-takes/${takeId}/sheet`)).status, 404)
      assert.deepEqual((await omar.ok('/api/admin/receivables?q=nazih')).data.customers, []); assert.deepEqual((await omar.ok(`/api/admin/invoices?customer=${customers.customer}&item=${products.id}:`)).data.items, [])
      assert.deepEqual((await omar.ok('/api/admin/orders?q=nazih')).data.customers, []); assert.deepEqual((await omar.ok(`/api/admin/orders?customer=${customers.customer}&item=${products.id}:`)).data.items, [])
      for (const [kind, id] of [['invoice', linked.invoice], ['quote', linked.quote], ['driver', orders.driver]]) assert.equal((await omar.send('/api/admin/links', 'PATCH', { kind, id, action: 'off' })).status, 404, `link of ${kind}`)
      assert.equal((await omar.send(`/api/admin/invoices/${linked.invoice}`, 'PATCH', { action: 'checkPayment', ref: [...bank.orders.keys()].at(-1) })).status, 404); assert.ok(!(await omar.send('/admin/settings/online-payment')).text.includes('SHOP1'))
      for (const [kind, id] of [['orders', orders.order], ['quotes', orders.quote], ['orders', `${orders.order}/edit`], ['deliveries', orders.delivery]]) assert.equal((await omar.send(`/admin/${kind}/${id}`)).status, 404, `${kind}/${id}`)
      assert.deepEqual((await omar.ok('/api/admin/till/customers?q=nazih')).data.customers, []); assert.deepEqual((await omar.ok(`/api/admin/till/customers?id=${customers.customer}`)).data, { owed: 0, ahead: 0, points: 0 }); assert.deepEqual((await omar.ok(`/api/admin/till/items?customer=${customers.customer}&item=${products.id}:`)).data.items, [])
      const whole = { name: 'X', sku: 'X', basePrice: 1, status: 'ACTIVE' }
      for (const [path, method, body, status] of [
        [`/api/admin/products/${products.id}`, 'PATCH', { ...whole, updatedAt: '' }, 404], [`/api/admin/products/${products.id}`, 'DELETE', undefined, 404], [`/api/admin/products/${products.id}/duplicate`, 'POST', undefined, 404],
        ['/api/admin/products', 'POST', { ...whole, categoryIds: [products.category] }, 409], ['/api/admin/products/prices', 'POST', { scope: { type: 'category', value: products.category }, change: { mode: 'set', value: 1 } }, 400], ['/api/admin/products/prices', 'POST', { action: 'undo' }, 400],
        ['/api/admin/categories', 'PATCH', { id: products.category, name: 'X' }, 404], ['/api/admin/categories', 'POST', { name: 'X', parentId: products.category }, 404], ['/api/admin/option-lists', 'PATCH', { id: products.list, name: 'X', option: 'Size', values: [{ name: 'S' }] }, 404], ['/api/admin/option-lists', 'DELETE', { id: products.list }, 404], ['/api/admin/categories', 'DELETE', { id: products.category }, 404], ['/api/admin/custom-fields', 'PATCH', { id: products.field, name: 'X' }, 404], ['/api/admin/custom-fields', 'DELETE', { id: products.field }, 404],
        ['/api/admin/locations', 'PATCH', { id: stock.location, name: 'X' }, 404], ['/api/admin/locations', 'DELETE', { id: stock.location }, 404], ['/api/admin/stock', 'POST', { ...item, kind: 'add', quantity: 1, reason: 'mine now' }, 400], ['/api/admin/stock', 'PATCH', { ...item, level: 1 }, 400],
        ['/api/admin/transfers', 'POST', { fromId: stock.location, toId: 'x', lines: [{ productId: products.id, quantity: 1 }] }, 400], ...['send', 'receive', 'cancel'].map(action => [`/api/admin/transfers/${transferId}`, 'PATCH', { action }, 404] as const),
        ['/api/admin/stock-takes', 'POST', { locationId: stock.location }, 400], ...['remove', 'cancel'].map(action => [`/api/admin/stock-takes/${takeId}`, 'PATCH', { action }, 404] as const), [`/api/admin/stock-takes/${takeId}`, 'PATCH', { action: 'count', ...item, counted: 1 }, 404],
        ['/api/admin/batches', 'POST', { ...item, lot: 'X', quantity: 1 }, 400], ['/api/admin/batches', 'PATCH', { id: batches.batch, action: 'write-off', quantity: 1, reason: 'mine now' }, 404], ['/api/admin/batches', 'PATCH', { id: batches.batch, lot: 'X', remaining: 1 }, 404], ['/api/admin/batches', 'DELETE', { id: batches.batch }, 404],
        ['/api/admin/customers', 'PATCH', { id: customers.customer, name: 'X' }, 404], ['/api/admin/customers', 'DELETE', { id: customers.customer }, 404], [`/api/admin/customers/${customers.customer}/addresses`, 'POST', { line1: 'X', city: 'X' }, 404], [`/api/admin/customers/${customers.customer}/addresses`, 'DELETE', { id: 'x' }, 404], [`/api/admin/customers/${customers.customer}/price?productId=${products.id}`, 'GET', undefined, 404],
        ['/api/admin/price-lists', 'PATCH', { id: customers.list, name: 'XX' }, 404], ['/api/admin/price-lists', 'DELETE', { id: customers.list }, 404], [`/api/admin/price-lists/${customers.list}/prices`, 'POST', { productId: products.id, price: 1 }, 404], [`/api/admin/price-lists/${customers.list}/prices`, 'DELETE', { id: 'x' }, 404], [`/api/admin/price-lists/${customers.list}/prices/sheet`, 'GET', undefined, 404], [`/api/admin/price-lists/${customers.list}/prices?productId=${products.id}`, 'GET', undefined, 404],
        ['/api/admin/invoices', 'POST', { clientRef: 'b-reaches-a', customerId: customers.customer, total: 5, lines: [{ description: 'X', quantity: 1, unitPrice: 5 }] }, 404], [`/api/admin/invoices/${invoices.invoice}`, 'PATCH', { action: 'void', reason: 'mine now' }, 404], [`/api/admin/invoices/${invoices.invoice}`, 'PATCH', { action: 'credit', clientRef: 'b-reaches-a', reason: 'mine now', amount: 1 }, 404],
        ['/api/admin/orders', 'POST', { kind: 'ORDER', clientRef: 'b-reaches-a', customerId: customers.customer, total: 5, lines: [{ description: 'X', quantity: 1, unitPrice: 5 }] }, 404], ...['confirm', 'hold', 'end'].map(action => [`/api/admin/orders/${orders.order}`, 'PATCH', { action, kind: 'ORDER', reason: 'mine now' }, 404] as const), [`/api/admin/orders/${orders.quote}`, 'PATCH', { action: 'accept' }, 404],
        ['/api/admin/deliveries', 'POST', { orderId: orders.order, clientRef: 'b-reaches-a', lines: [{ id: 'x', quantity: 1 }] }, 404], ...['arrived', 'back', 'driver'].map(action => [`/api/admin/deliveries/${orders.delivery}`, 'PATCH', { action, reason: 'mine now' }, 404] as const), [`/api/admin/drivers/${orders.driver}`, 'PATCH', { name: 'X' }, 404],
        ['/api/admin/till/shifts', 'POST', { clientRef: 'b-reaches-a', registerId: till.register }, 404], [`/api/admin/till/shifts/${till.shift}`, 'PATCH', { usd: 0, lbp: 0 }, 404], ['/api/admin/till/registers', 'PATCH', { id: till.register, name: 'X', locationId: stock.location }, 400],
        ['/api/admin/till/returns', 'POST', { saleId: till.sale, clientRef: 'b-reaches-a', reason: 'mine now', method: 'CASH', total: 1, lines: [{ id: 'x', quantity: 1 }] }, 409], ['/api/admin/till/payments', 'POST', { clientRef: 'b-reaches-a', customerId: customers.customer, amount: 1, method: 'CASH', ahead: true }, 409],
        ['/api/admin/customer-payments', 'POST', { clientRef: 'b-reaches-a', customerId: customers.customer, amount: 1, method: 'CASH', ahead: true }, 404], [`/api/admin/customer-payments/${invoices.payment}`, 'PATCH', { reason: 'mine now' }, 404], [`/api/admin/receivables/${customers.customer}`, 'PATCH', { action: 'terms', days: 1 }, 404], [`/api/admin/receivables/${customers.customer}`, 'PATCH', { action: 'writeOff', clientRef: 'b-reaches-a', amount: 1, reason: 'mine now' }, 404],
        [`/api/admin/suppliers/${buying.supplier}/prices`, 'POST', { productId: products.id, price: 1 }, 404], [`/api/admin/suppliers/${buying.supplier}/prices`, 'DELETE', { id: 'x' }, 404], [`/api/admin/suppliers/${buying.supplier}/prices/sheet`, 'GET', undefined, 404],
        ['/api/admin/suppliers', 'PATCH', { id: buying.supplier, name: 'X' }, 404], ['/api/admin/suppliers', 'DELETE', { id: buying.supplier }, 404], ['/api/admin/purchase-orders', 'POST', { supplierId: buying.supplier, locationId: stock.location, lines: [{ productId: products.id, quantity: 1 }] }, 400], ['/api/admin/purchase-orders', 'POST', { action: 'reorder', lines: [{ productId: products.id, quantity: 1, coming: 0 }] }, 400],
        ...['place', 'reopen', 'cancel', 'finish'].map(action => [`/api/admin/purchase-orders/${buying.order.split('/').at(-1)}`, 'PATCH', { action }, 404] as const), [`/api/admin/purchase-orders/${buying.order.split('/').at(-1)}`, 'PATCH', { action: 'receive', lines: [{ id: 'x', quantity: 1 }] }, 404],
        ['/api/admin/bills', 'POST', { clientRef: 'b-reaches-a', supplierId: buying.supplier, lines: [{ description: 'X', quantity: 1, unitCost: 1 }] }, 400], ['/api/admin/supplier-payments', 'POST', { clientRef: 'b-reaches-a', supplierId: buying.supplier, amount: 1, method: 'CASH', ahead: true }, 400], [`/api/admin/supplier-payments/${bills.payment}`, 'PATCH', { reason: 'mine now' }, 404],
        [`/api/admin/bills/${bills.service}`, 'PATCH', { action: 'void', reason: 'mine now' }, 404], [`/api/admin/bills/${bills.bill}`, 'PATCH', { action: 'return', clientRef: 'b-reaches-a', reason: 'mine now', lines: [{ id: 'x', quantity: 1 }] }, 404],
      ] as const) assert.equal((await omar.send(path, method, body)).status, status, `${method} ${path}`)
      // B's export holds nothing of A, also when it asks for A's category; B's import of A's SKU finds no product.
      const cookie = `erpello_session=${omar.cookies.get('erpello_session')}`
      for (const query of ['', `?category=${products.category}`]) assert.equal((await readTable(new Uint8Array(await (await fetch(`${BASE}/api/admin/products/export${query}`, { headers: { cookie } })).arrayBuffer())).catch(e => e.key)), 'import.err.empty')
      const tried = await (await fetch(`${BASE}/api/admin/products/import?mode=update`, { method: 'POST', headers: { cookie, origin: BASE }, body: 'SKU,Price\nOIL,1' })).json(); assert.equal(tried.entries[0].action, 'skip')
      for (const action of ['DELETE', 'ARCHIVED']) assert.equal((await omar.ok('/api/admin/products/bulk', 'POST', { ids: [products.id], action })).data.count, 0)
      assert.deepEqual((await admin('SELECT name, status FROM "Product" ORDER BY name', urlOf(names[1]))), [{ name: 'Blue mug', status: 'ACTIVE' }, { name: 'Field Phone', status: 'ACTIVE' }, { name: 'Halloumi, loose', status: 'ACTIVE' }, { name: 'Koura olive oil', status: 'ACTIVE' }, { name: 'Rose soap', status: 'ACTIVE' }])
      const spoofed = await omar.send('/admin', 'GET', undefined, { 'x-company-id': idA, 'x-forwarded-host': 'cedar.example' })
      assert.match(spoofed.text, /Jasmine Foods/); assert.ok(!spoofed.text.includes(A.name))
      // Changing his own company leaves A's as it was.
      await omar.ok('/api/admin/company', 'PATCH', { name: 'Jasmine Foods', vatNumber: '999', country: 'AE', timeZone: 'Asia/Dubai' })
      assert.equal((await admin('SELECT "vatNumber" AS v FROM "CompanyProfile"', urlOf(names[1])))[0].v, '123456-601')
    })
    await check('A sees its own logo; signed out, nothing opens', async () => {
      await rana.signIn()
      const file = await rana.ok(`/api/files/${logoA}`)
      assert.equal(file.headers.get('content-type'), 'image/png'); assert.match(file.headers.get('cache-control')!, /no-store/)
      assert.equal((await rana.ok(`/api/files/${products.photo}`)).headers.get('content-type')?.slice(0, 6), 'image/')
      const nobody = new Person('nobody')
      for (const path of PAGES) assert.match((await nobody.send(path)).location ?? '', /\/admin\/login$/, path)
      assert.equal((await nobody.send(`/api/files/${logoA}`)).status, 401)
      assert.equal((await nobody.send('/api/admin/users', 'POST', {})).status, 401)
      const forged = new Person('forged'); forged.cookies.set('erpello_session', rana.cookies.get('erpello_session')!.slice(0, -6) + 'AAAAAA')
      assert.match((await forged.send('/admin')).location ?? '', /login/)
      assert.equal((await rana.send('/api/admin/company', 'PATCH', {}, { origin: 'https://evil.example' })).status, 403)
    })
    // 50: over plain PostgreSQL each page holds up to 5 connections. (On Neon single queries go over HTTP and hold none.)
    await check('50 pages at once from both companies, twice: each shows only its own', async () => {
      for (let round = 0; round < 2; round++) {
        const results = await Promise.all(Array.from({ length: 50 }, (_, i) => (i % 2 ? rana : omar).send('/admin/users').then(r => ({ i, r }))))
        for (const { i, r } of results) { assert.equal(r.status, 200, `${results.filter(x => x.r.status !== 200).length} failed: ${r.text.slice(-700)}`); assert.ok(r.text.includes(i % 2 ? A.name : B.name)); assert.ok(!r.text.includes(i % 2 ? 'Omar' : 'Rana')) }
      }
    })
    await check('one person in two companies chooses one, and can switch', async () => {
      const { data } = await omar.ok('/api/admin/users', 'POST', { name: 'Maya in Jasmine', email: 'maya@cedar.example', role: 'SUPPORT' })
      const token = data.path.split('/join/')[1]
      assert.equal((await maya.join(token, 'not-her-password')).status, 401)
      assert.equal((await maya.join(token)).status, 200)
      assert.match((await maya.ok('/admin')).text, /Cedar Trading/)
      await maya.ok('/api/admin/companies', 'POST', { id: idB }); assert.match((await maya.ok('/admin')).text, /Maya in Jasmine/)
      const again = await maya.signIn()
      assert.deepEqual(again.choose.map((c: any) => c.name), [A.name, B.name])
      await maya.ok('/api/admin/login/company', 'POST', { id: idA })
      // Neither owner may now reset her sign-in: it would open the other company.
      const [{ id }] = await admin(`SELECT id FROM "User" WHERE email = 'maya@cedar.example'`, urlOf(names[2]))
      assert.equal((await omar.send('/api/admin/users/link', 'POST', { id, kind: 'reset' })).status, 409)
    })
    await check('turning someone off ends their session at once, in that company only', async () => {
      const [{ id }] = await admin(`SELECT id FROM "User" WHERE email = 'maya@cedar.example'`, urlOf(names[1]))
      assert.equal((await rana.send('/api/admin/users', 'PATCH', { id, isActive: false })).data.code, 'REAUTH_REQUIRED')
      await rana.confirm(); await rana.ok('/api/admin/users', 'PATCH', { id, isActive: false })
      assert.match((await maya.send('/admin')).location ?? '', /login/)
      await maya.signIn(); assert.match((await maya.ok('/admin')).text, /Maya in Jasmine/)
      assert.equal((await rana.send('/api/admin/users', 'PATCH', { id: ranaId, isActive: false })).status, 400, 'not yourself')
    })
    await check('the activity log says who did what', async () => {
      const { text } = await rana.ok('/admin/activity')
      for (const words of ['Turned a person off', 'Changed the logo', 'Added a product', 'Changed many prices', 'Added a role', 'Joined the company', 'Turned on 2-step login']) assert.ok(text.includes(words), words)
    })
    await check('guessing a password is stopped after 8 tries', async () => {
      const guesser = new Person(B.email), statuses: number[] = []
      for (let i = 0; i < 10; i++) statuses.push((await guesser.send('/api/admin/login', 'POST', { email: B.email, password: `wrong-guess-${i}` }, { 'cf-connecting-ip': '203.0.113.9' })).status)
      assert.deepEqual([statuses[0], statuses.at(-1)], [401, 429])
    })
    await nightJobChecks({ BASE, check, books: [names[1], names[2]].map(n => (query: string) => admin(query, urlOf(n))) })
    await operatorChecks({ BASE, browser, check, shot: SHOTS, controlUrl: urlOf(names[0]), usedUrl: urlOf(names[1]), emptyUrl: urlOf(names[3]), staff: omar, companyB: idB, PASSWORD })
    await check('when a company\'s database is down its people see an error, never made-up data; the other company works', async () => {
      await control('UPDATE company SET database_url_sealed = $2 WHERE id = $1', [idA, await seal('company-database', idA, 'postgresql://x:x@127.0.0.1:1/none')])
      const res = await rana.send('/admin/users'); assert.ok(!res.text.includes('Rana'))
      assert.equal((await rana.send('/api/admin/profile', 'PATCH', { name: 'R' })).status, 500)
      await page.goto(`${BASE}/admin/users`); await page.getByRole('heading', { name: 'This page could not be loaded' }).waitFor(); await shot('07-database-down')
      assert.match((await omar.ok('/admin')).text, /Jasmine Foods/)
    })
    console.log(`\nPassed: ${passed} checks.`)
  } catch (e) { await new Promise(r => setTimeout(r, 1500)); console.error(log.split('\n').filter(l => l.trim() && !/wrangler:info|socket has been closed|^\s+at /.test(l)).slice(-40).join('\n')); throw e }
  finally { await browser.close(); await bank.close(); try { process.kill(-worker.pid!, 'SIGTERM') } catch {} }
}
main().catch(e => { console.error(e); process.exitCode = 1 }).finally(async () => { await closeControl(); for (const name of names) await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); process.exit() })
