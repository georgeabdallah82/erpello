import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { timeStep, totpAt } from '@/lib/two-step'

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
    await page.getByRole('heading', { name: 'Companies' }).waitFor(); await page.getByText('Cedar Trading').waitFor()
    await page.goto(address); await page.getByRole('heading', { name: 'This link no longer works' }).waitFor(); await page.goto(`${BASE}/operator`)
  })
  let join = ''
  await check('the operator adds a company; a wrong, used or unreachable database is refused; its owner gets in', async () => {
    await page.getByRole('button', { name: 'Add a company' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Owner’s email' }), add = dialog.getByRole('button', { name: 'Add a company' })
    await page.getByLabel('Company name').fill('Batroun Bakery'); await page.getByLabel('Owner’s name').fill('Nour'); await page.getByLabel('Owner’s email').fill('nour@bakery.example')
    await page.getByLabel('Address of its database').fill('erpello.workers.dev'); await picture('20-operator-add'); await add.click(); await confirm(); await dialog.getByRole('alert').filter({ hasText: 'not a database address' }).waitFor()
    for (const [url, says] of [[usedUrl, 'already in use'], ['postgresql://u:p@127.0.0.1:1/none', 'can’t be opened']]) { await page.getByLabel('Address of its database').fill(url); await add.click(); await dialog.getByRole('alert').filter({ hasText: says }).waitFor() }
    await page.getByLabel('Address of its database').fill(emptyUrl); await add.click()
    join = (await page.getByTestId('link').textContent())!; await page.getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).waitFor(); await picture('21-operator')
    const owner = await browser.newContext(), door = await owner.newPage()
    await door.goto(join); await door.getByLabel('New password').fill(PASSWORD); await door.getByRole('button', { name: 'Join' }).click(); await door.getByRole('link', { name: 'Go to sign in' }).click()
    await door.getByLabel('Email').fill('nour@bakery.example'); await door.getByLabel('Password').fill(PASSWORD); await door.getByRole('button', { name: 'Sign in' }).click()
    await door.getByLabel('Code', { exact: true }).fill(await totpAt((await door.getByTestId('totp-key').textContent())!.trim(), timeStep(Date.now()))); await door.getByRole('button', { name: 'Turn it on' }).click(); await door.getByRole('button', { name: 'I have saved them' }).click()
    await door.getByRole('heading', { name: 'Hello, Nour' }).waitFor(); await door.goto(`${BASE}/admin/products`); await door.getByText('No products yet').waitFor()
    // Off: the owner is out at the next click, and nobody else is.
    await page.reload(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click(); await page.getByRole('button', { name: 'Turn on: Batroun Bakery' }).waitFor()
    await door.goto(`${BASE}/admin/products`); await door.waitForURL('**/admin/login'); assert.match((await staff.ok('/admin')).text, /Jasmine Foods/)
    await page.getByRole('button', { name: 'Turn on: Batroun Bakery' }).click(); await page.getByRole('button', { name: 'Turn off: Batroun Bakery' }).waitFor()
    await door.goto(`${BASE}/admin/products`); await door.getByText('No products yet').waitFor(); await owner.close()
  })
  await check('company people can’t reach the operator’s page or work, and the operator’s sign-in opens no company', async () => {
    assert.match((await staff.send('/operator')).location ?? '', /\/operator\/login$/)
    for (const [path, method] of [['companies', 'POST'], ['companies', 'PATCH'], ['companies/link', 'POST'], ['reauth', 'POST']]) assert.equal((await staff.send(`/api/operator/${path}`, method, { id: companyB, status: 'suspended', email: 'omar@jasmine.example' })).status, 401, path)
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
