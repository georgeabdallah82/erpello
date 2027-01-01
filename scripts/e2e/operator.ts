import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { timeStep, totpAt } from '@/lib/two-step'
import { admin } from '../lib/test-databases'

// The admin page of whoever runs Erpello: signing in, adding a company by itself, turning one off, and staying apart
// from every company's people.
type Kit = { BASE: string; browser: any; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot?: string; controlUrl: string; usedUrl: string; emptyUrl: string; staff: any; companyB: string; PASSWORD: string }
export async function operatorChecks({ BASE, browser, check, shot, controlUrl, usedUrl, emptyUrl, staff, companyB, PASSWORD }: Kit) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shot ? 2 : 1 }), page = await context.newPage()
  const problems: string[] = []
  page.on('pageerror', (e: Error) => problems.push(e.message))
  const picture = async (name: string) => { if (shot) await page.screenshot({ path: `${shot}/${name}.png`, fullPage: true }) }
  const link = () => { const r = spawnSync('npx', ['tsx', 'scripts/company.ts', 'operator', '--email', 'boss@erpello.example'], { encoding: 'utf8', env: { ...process.env, CONTROL_DATABASE_URL: controlUrl, APP_URL: BASE } }); assert.equal(r.status, 0, r.stderr); return r.stdout.match(/http\S+\/operator\/join\/[\w-]+/)![0] }
  const confirm = async () => { await page.getByLabel('Password or code').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click() }

  await check('the operator makes their sign-in from a one-use link, with 2-step login', async () => {
    await page.goto(`${BASE}/operator`); await page.waitForURL('**/operator/login')
    const address = link()
    await page.goto(address); await page.getByLabel('New password').fill(PASSWORD); await page.getByRole('button', { name: 'Save the new password' }).click()
    await page.getByRole('link', { name: 'Go to sign in' }).click(); await page.waitForURL('**/operator/login')
    await page.getByLabel('Email').fill('boss@erpello.example'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click()
    const secret = (await page.getByTestId('totp-key').textContent())!.trim()
    await page.getByLabel('Code', { exact: true }).fill(await totpAt(secret, timeStep(Date.now()))); await page.getByRole('button', { name: 'Turn it on' }).click(); await page.getByRole('button', { name: 'I have saved them' }).click()
    await page.getByRole('heading', { name: 'Clients' }).waitFor(); await page.getByText('Cedar Trading').waitFor()
    await page.goto(address); await page.getByRole('heading', { name: 'This link no longer works' }).waitFor(); await page.goto(`${BASE}/operator`)
  })
  let join = ''
  const owner = await browser.newContext(), door = await owner.newPage()
  await check('the operator adds a company; a wrong, used or unreachable database is refused; its owner gets in', async () => {
    await page.getByRole('button', { name: 'Add a client' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Admin’s email' }), add = dialog.getByRole('button', { name: 'Add a client' })
    await page.getByLabel('Company name').fill('Batroun Bakery'); await page.getByLabel('Admin’s name').fill('Nour'); await page.getByLabel('Admin’s email').fill('nour@bakery.example')
    await page.getByLabel('Address of its database').fill('erpello.workers.dev'); await picture('20-operator-add'); await add.click(); await confirm(); await dialog.getByRole('alert').filter({ hasText: 'not a database address' }).waitFor()
    for (const [url, says] of [[usedUrl, 'already in use'], ['postgresql://u:p@127.0.0.1:1/none', 'can’t be opened']]) { await page.getByLabel('Address of its database').fill(url); await add.click(); await dialog.getByRole('alert').filter({ hasText: says }).waitFor() }
    await page.getByLabel('Address of its database').fill(emptyUrl); await dialog.getByRole('checkbox', { name: /^Buying/ }).uncheck(); await add.click()
    join = (await page.getByTestId('link').textContent())!; await page.getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).waitFor(); await picture('21-operator')
    await door.goto(join); await door.getByLabel('New password').fill(PASSWORD); await door.getByRole('button', { name: 'Join' }).click(); await door.getByRole('link', { name: 'Go to sign in' }).click()
    await door.getByLabel('Email').fill('nour@bakery.example'); await door.getByLabel('Password').fill(PASSWORD); await door.getByRole('button', { name: 'Sign in' }).click()
    await door.getByLabel('Code', { exact: true }).fill(await totpAt((await door.getByTestId('totp-key').textContent())!.trim(), timeStep(Date.now()))); await door.getByRole('button', { name: 'Turn it on' }).click(); await door.getByRole('button', { name: 'I have saved them' }).click()
    await door.getByRole('heading', { name: 'Hello, Nour' }).waitFor(); await door.goto(`${BASE}/admin/products`); await door.getByText('No products yet').waitFor()
    // Off: the owner is out at the next click, and nobody else is.
    await page.reload(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click(); await page.getByRole('button', { name: 'Turn on: Batroun Bakery' }).waitFor()
    await door.goto(`${BASE}/admin/products`); await door.waitForURL('**/admin/login'); assert.match((await staff.ok('/admin')).text, /Jasmine Foods/)
    await page.getByRole('button', { name: 'Turn on: Batroun Bakery' }).click(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).waitFor()
    await door.goto(`${BASE}/admin/products`); await door.getByText('No products yet').waitFor(); 
    // Only what was bought: neither the page, the menu nor the API of the rest.
    for (const path of ['/admin/suppliers', '/admin/purchase-orders', '/admin/reorder']) { await door.goto(BASE + path); await door.getByRole('heading', { name: 'You can’t open this page' }).waitFor() }
    assert.equal(await door.getByRole('link', { name: 'Purchase orders' }).count(), 0); await door.goto(`${BASE}/admin/locations`); await door.getByRole('heading', { name: 'Locations' }).waitFor()
    assert.equal(await door.evaluate(() => fetch('/api/admin/suppliers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"X"}' }).then(r => r.status)), 403)
    await door.goto(`${BASE}/admin/users`); await door.getByRole('tab', { name: 'Roles' }).click(); await door.getByRole('button', { name: 'Add a role' }).click(); assert.equal(await door.getByLabel('Purchase orders: See').count(), 0); await door.getByLabel('Stock: See', { exact: true }).waitFor()
    // The super admin sees every module, from their own page and inside a client that hasn't bought it; the client still doesn't.
    const areas = page.getByRole('navigation', { name: 'Areas' }), pages = areas.getByRole('group', { name: 'Pages in this area' })
    await areas.getByRole('button', { name: 'Bills' }).click(); await pages.getByRole('button', { name: 'Supplier bills' }).click(); await page.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Batroun Bakery' }).getByText('Not bought').waitFor(); await picture('45-which-client')
    await page.getByRole('dialog').getByRole('button', { name: 'Open: Batroun Bakery' }).click(); await page.waitForURL('**/admin/bills'); await page.getByRole('heading', { name: 'Supplier bills' }).waitFor(); await page.getByText('only you see this page').waitFor(); await picture('46-not-bought')
    for (const [area, name] of [['stock', 'Stock value'], ['buying', 'Suppliers'], ['books', 'Accounts'], ['settings', 'Users and roles']]) { await page.goto(`${BASE}/admin`); await page.locator(`.rail [data-app=${area}]`).click(); await page.getByRole('navigation', { name: 'Pages in this area' }).getByRole('link', { name: new RegExp(`^${name}`) }).waitFor() }
    await door.goto(`${BASE}/admin/bills`); await door.getByRole('heading', { name: 'You can’t open this page' }).waitFor(); await page.goto(`${BASE}/operator`)
    await page.getByRole('button', { name: 'Modules: Batroun Bakery' }).click(); await page.getByRole('dialog').getByRole('checkbox', { name: /^Buying/ }).check(); await picture('27-modules'); await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await page.getByRole('dialog').waitFor({ state: 'detached' })
    await door.goto(`${BASE}/admin/suppliers`); await door.getByRole('heading', { name: 'Suppliers' }).waitFor()
  })
  await check('one feature is turned off for one client: its page, its menu and its API are gone there, and nowhere else', async () => {
    const dialog = page.getByRole('dialog'), open = async () => { await page.goto(`${BASE}/operator`); await page.getByRole('button', { name: 'Modules: Batroun Bakery' }).click(); await dialog.getByRole('group', { name: 'Modules' }).waitFor() }, save = async () => { await dialog.getByRole('button', { name: 'Save' }).click(); await dialog.waitFor({ state: 'detached' }) }
    const call = (p: any, path: string, method = 'POST') => p.evaluate(([u, method]: string[]) => fetch(u, { method, headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status), [path, method])
    await door.goto(`${BASE}/admin/batches`); await door.getByRole('heading', { name: 'Batches and expiry' }).waitFor(); assert.notEqual(await call(door, '/api/admin/batches'), 403)
    await open(); await dialog.locator('.module').filter({ has: page.getByRole('checkbox', { name: /^Stock/ }) }).locator('summary').click(); await dialog.getByRole('checkbox', { name: 'Batches and expiry dates' }).uncheck(); await picture('27-features'); await save(); await page.getByRole('row').filter({ hasText: 'Batroun Bakery' }).getByText('Features off: 1').waitFor()
    await door.goto(`${BASE}/admin/batches`); await door.getByRole('heading', { name: 'You can\u2019t open this page' }).waitFor(); assert.equal(await call(door, '/api/admin/batches'), 403); assert.ok([403, 404].includes(await call(door, '/api/admin/%62atches')), 'nor written another way'); await door.goto(`${BASE}/admin/stock`); await door.getByRole('heading', { name: 'Stock levels' }).waitFor(); assert.equal(await door.locator('a[href="/admin/batches"]').count(), 0)
    assert.match((await staff.ok('/admin/batches')).text, /Batches/); assert.ok([401, 403].includes(await call(door, '/api/operator/companies/modules', 'PATCH')), 'a client can\u2019t change what it has')
    // A kind of business fills in the boxes, and each can still be changed.
    await open(); await dialog.getByLabel('Start from a kind of business').selectOption('Thrift shop'); assert.equal(await dialog.getByRole('checkbox', { name: /^Accounting/ }).isChecked(), false); await dialog.getByLabel('Start from a kind of business').selectOption('Everything'); for (const name of [/^Selling/, /^Till/, /^Accounting/]) { const box = dialog.getByRole('checkbox', { name }); if (await box.isChecked()) await box.uncheck() }
    await save(); await door.goto(`${BASE}/admin/batches`); await door.getByRole('heading', { name: 'Batches and expiry' }).waitFor()
  })
  await check('the super admin goes into a client, adds a person there, and the client sees what was done and by whom', async () => {
    await page.getByRole('button', { name: 'Open: Batroun Bakery' }).click(); await page.waitForURL('**/admin'); await page.getByText('You are inside Batroun Bakery').waitFor(); await picture('28-inside')
    await page.goto(`${BASE}/admin/users`); await page.getByRole('row').filter({ hasText: 'nour@bakery.example' }).waitFor(); assert.equal(await page.getByRole('row').filter({ hasText: 'boss@' }).count(), 0)
    await page.getByRole('button', { name: 'Add a person' }).click(); await page.getByLabel('Name').fill('Sami'); await page.getByLabel('Email').fill('sami@bakery.example'); await page.getByLabel('Role', { exact: true }).selectOption({ label: 'Admin' }); await page.getByRole('button', { name: 'Add and make a link' }).click()
    await page.getByTestId('link').waitFor(); await page.getByRole('button', { name: 'Close' }).click(); await page.getByRole('row').filter({ hasText: 'sami@bakery.example' }).waitFor()
    // The client's admin: the same power over their own people, none over Erpello, and the visit is in their log.
    // The log opens on their own people; Erpello's changes are one click away.
    await door.goto(`${BASE}/admin/activity`); await door.getByRole('row').filter({ hasText: 'Signed in' }).first().waitFor(); assert.equal(await door.getByRole('row').filter({ hasText: 'Erpello opened this company' }).count(), 0); assert.equal(await door.getByRole('row').filter({ hasText: 'Sami' }).count(), 0)
    await door.getByRole('link', { name: 'See them' }).click(); const visits = door.getByRole('row').filter({ hasText: 'Erpello opened this company' }); await visits.first().waitFor(); assert.equal(await visits.count(), 2, 'every visit is there'); await door.getByRole('row').filter({ hasText: 'Added a person' }).filter({ hasText: 'Sami' }).waitFor(); assert.ok(!(await door.content()).includes('boss@'))
    const [{ id }] = await admin(`SELECT id FROM operator_account WHERE email = 'boss@erpello.example'`, controlUrl)
    for (const [path, method, body] of [['users', 'PATCH', { id, isActive: false }], ['users', 'PATCH', { id, role: 'EDITOR' }], ['users/link', 'POST', { id, kind: 'join' }]] as const) assert.ok([403, 404].includes(await door.evaluate(([p, m, b]: any) => fetch(`/api/admin/${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.status), [path, method, body])), path)
    await door.goto(`${BASE}/admin/users`); await door.getByRole('button', { name: 'Add a person' }).click(); await door.getByLabel('Name').fill('Zeina'); await door.getByLabel('Email').fill('zeina@bakery.example'); assert.equal(await door.getByLabel('Role', { exact: true }).getByRole('option', { name: /Erpello/ }).count(), 0)
    assert.deepEqual(await door.evaluate(() => Promise.all(['companies', 'companies/open', 'companies/modules'].map((p, i) => fetch(`/api/operator/${p}`, { method: i === 2 ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status)))), [401, 401, 401]); await owner.close()
  })
  await check('two clients in two tabs: the older tab changes nothing in the other one', async () => {
    const second = await context.newPage(); await page.goto(`${BASE}/admin/suppliers`); await page.getByRole('button', { name: 'Add a supplier' }).click(); await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('For the bakery')
    await second.goto(`${BASE}/operator`); await second.getByRole('button', { name: 'Open: Jasmine Foods' }).click(); await second.getByText('You are inside').waitFor()
    await page.getByRole('heading', { name: 'Another company is open now' }).waitFor()
    // Also when the older tab asks anyway, and when only the way in is left without the sign-in.
    const shown = await page.locator('[data-company]').getAttribute('data-company'); assert.equal(await page.evaluate((id: string) => fetch('/api/admin/suppliers', { method: 'POST', headers: { 'content-type': 'application/json', 'x-erpello-shown': id }, body: '{"name":"For the bakery"}' }).then(r => r.status), shown), 409)
    await second.goto(`${BASE}/admin/suppliers`); await second.getByRole('heading', { name: 'Suppliers' }).waitFor(); assert.ok(!(await second.content()).includes('For the bakery'))
    const visit = (await context.cookies()).find((c: any) => c.name === 'erpello_op_company').value, ask = (cookie: string) => fetch(`${BASE}/admin`, { redirect: 'manual', headers: { cookie } }).then(r => r.headers.get('location') ?? '')
    assert.match(await ask(`erpello_op_company=${visit}`), /operator\/login/); assert.match(await ask(`erpello_op_company=${visit}; erpello_session=${staff.cookies.get('erpello_session')}`), /operator\/login/, 'never falls back to another session'); assert.match(await ask(`erpello_session=${visit}`), /admin\/login/)
    assert.equal(await second.evaluate(() => fetch('/api/admin/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(r => r.status)), 403)
    await second.getByRole('button', { name: 'Back to my clients' }).click(); await second.getByRole('heading', { name: 'Clients' }).waitFor(); await second.goto(`${BASE}/admin`); await second.waitForURL('**/admin/login'); await second.close(); await page.goto(`${BASE}/operator`)
  })
  await check('company people can’t reach the operator’s page or work, and the operator’s sign-in opens no company', async () => {
    assert.match((await staff.send('/operator')).location ?? '', /\/operator\/login$/)
    for (const [path, method] of [['companies', 'POST'], ['companies', 'PATCH'], ['companies/link', 'POST'], ['companies/open', 'POST'], ['companies/modules', 'PATCH'], ['reauth', 'POST']]) assert.equal((await staff.send(`/api/operator/${path}`, method, { id: companyB, status: 'suspended', email: 'omar@jasmine.example' })).status, 401, path)
    // A company session offered as the operator's, and the other way round.
    const cookies = await context.cookies(), op = cookies.find((c: any) => c.name === 'erpello_op').value, session = staff.cookies.get('erpello_session')
    const ask = (path: string, cookie: string) => fetch(BASE + path, { redirect: 'manual', headers: { cookie } })
    assert.match((await ask('/operator', `erpello_op=${session}`)).headers.get('location') ?? '', /operator\/login/)
    assert.match((await ask('/admin', `erpello_session=${op}`)).headers.get('location') ?? '', /admin\/login/)
    assert.equal((await staff.send('/api/operator/login', 'POST', { email: staff.email, password: PASSWORD })).status, 401)
    // The page's own hint says "postgresql://", so look for the real addresses, and for any address with a user in it.
    const html = await page.content()
    for (const url of [controlUrl, usedUrl, emptyUrl]) { assert.ok(!html.includes(url)); assert.ok(!html.includes(new URL(url).pathname.slice(1))) }
    assert.doesNotMatch(html, /postgres(ql)?:\/\/[^\s"\\]+@/)
  })
  await check('the operator’s page fits a phone and a computer in both languages, without errors', async () => {
    for (const lang of ['en', 'ar']) {
      await context.addCookies([{ name: 'erpello_lang', value: lang, url: BASE }])
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 860 }); await page.goto(`${BASE}/operator`); await page.locator('h1').waitFor()
        assert.ok(await page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `${lang} ${width}`); await picture(`operator-${lang}-${width}`)
      }
    }
    assert.deepEqual(problems, [])
  })
  await context.close()
}
