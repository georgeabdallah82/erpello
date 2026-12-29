import assert from 'node:assert/strict'

// A box's own barcode, scanned the way a scanner types: the code, then Enter. The oil (OIL-2) already comes in a box of 12.
type Kit = { BASE: string; page: any; product: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void> }
export async function codeChecks({ BASE, page, product, check, shot }: Kit) {
  const scan = async (code: string) => { await page.getByLabel('Find an item').fill(''); await page.getByLabel('Find an item').focus(); await page.keyboard.type(code); await page.keyboard.press('Enter') }
  await check('a box and an old label get barcodes, and scanning the box orders, moves and counts boxes', async () => {
    await page.goto(BASE + product); await page.getByRole('tab', { name: 'Packs and barcodes' }).click(); await page.getByRole('button', { name: 'Add a barcode' }).click(); await page.keyboard.type('15281234567893'); await page.keyboard.press('Enter'); await page.getByLabel('Barcode 2', { exact: true }).waitFor(); await page.keyboard.type('5280000000001')
    await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('alert').filter({ hasText: 'Choose which size the barcode 15281234567893 is for.' }).waitFor()
    const big = await page.getByLabel('Size for barcode 1').locator('option').filter({ hasText: /^1/ }).first().textContent()
    for (const n of [1, 2]) await page.getByLabel(`Size for barcode ${n}`).selectOption({ label: big }); await page.getByLabel('What barcode 1 is on').selectOption({ label: 'Box of 12' }); await shot('56-more-barcodes')
    await page.getByRole('button', { name: 'Save', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor(); await page.reload()
    assert.deepEqual([await page.getByLabel('Barcode 1', { exact: true }).inputValue(), await page.getByLabel('Barcode 2', { exact: true }).inputValue()], ['5280000000001', '15281234567893'])
    await page.goto(`${BASE}/admin/products?q=5280000000001`); await page.getByRole('link', { name: 'Koura olive oil' }).waitFor(); assert.equal(await page.getByRole('link', { name: 'Halloumi, loose' }).count(), 0)

    await page.goto(`${BASE}/admin/purchase-orders/new`); await scan('15281234567893'); const many = page.getByLabel(/^Quantity: /); await many.waitFor(); await page.getByText('12 pieces').waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('input')].some(i => i.value === '10.00'))
    await scan('15281234567893'); await page.getByText('24 pieces').waitFor(); assert.equal(await many.inputValue(), '2'); await page.getByLabel(/^Bought by: /).selectOption('1'); await many.fill('5'); await scan('15281234567893'); await page.waitForFunction(() => [...document.querySelectorAll('input')].some(i => i.value === '17')); await shot('57-scan-a-box')
    page.once('dialog', (d: any) => d.accept())
    await page.goto(`${BASE}/admin/transfers/new`); await scan('15281234567893'); await many.waitFor(); assert.equal(await many.inputValue(), '12'); await scan('5280000000001'); await page.waitForFunction(() => [...document.querySelectorAll('input')].some(i => i.value === '13'))
    page.once('dialog', (d: any) => d.accept())
    await page.goto(`${BASE}/admin/stock-takes`); await page.getByRole('button', { name: 'Start a stock take' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Start a stock take', exact: true }).click(); await page.waitForURL(/stock-takes\/[\w-]+$/)
    await scan('15281234567893'); await page.locator('#counted:focus').waitFor(); await page.keyboard.type('2'); await page.getByLabel('Loose pieces').fill('3'); await page.getByText('Together: 27').waitFor(); await shot('58-count-boxes'); await page.keyboard.press('Enter'); await page.getByRole('status').filter({ hasText: '27 counted' }).waitFor()
    await page.getByRole('button', { name: 'Cancel stock take' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Cancel stock take' }).click(); await page.getByRole('button', { name: 'Cancel stock take' }).waitFor({ state: 'detached' })
  })
}
