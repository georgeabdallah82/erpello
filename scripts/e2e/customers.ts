import assert from 'node:assert/strict'

// Customers, their addresses and groups, and what they pay. As the owner of company A, after the products.
export const CUSTOMER_PAGES = ['/admin/customers', '/admin/price-lists']
type Kit = { BASE: string; page: any; product: string; check: (name: string, work: () => Promise<unknown>) => Promise<void>; shot: (name: string) => Promise<void> }
export async function customerChecks({ BASE, page, check, shot }: Kit): Promise<{ customer: string; list: string; pages: Record<string, string> }> {
  const dialog = page.getByRole('dialog'), press = (name: string) => dialog.getByRole('button', { name, exact: true }).click(), closed = () => dialog.waitFor({ state: 'detached' }), last = () => page.url().split('?')[0].split('/').at(-1)!
  let customer = '', list = ''
  await check('a customer is added, with a group and an address, and found by phone', async () => {
    await page.goto(`${BASE}/admin/customers`); await page.getByText('No customers yet').waitFor(); await page.getByRole('button', { name: 'Add a customer' }).click()
    await dialog.getByLabel('Name', { exact: true }).fill('Em Nazih Restaurant'); await dialog.getByLabel('Phone', { exact: true }).fill('03/123 456'); await dialog.getByLabel('Person to ask for').fill('Nazih'); await dialog.getByLabel('New group').fill('Restaurants'); await shot('63-add-customer'); await press('Save')
    await page.getByRole('heading', { name: 'Em Nazih Restaurant' }).waitFor(); customer = last(); await page.getByText('C-00001').waitFor()
    await page.getByRole('button', { name: 'Add an address' }).click(); await dialog.getByLabel('Street and building').fill('Gouraud Street, Saad building'); await dialog.getByLabel('Town').fill('Beirut'); await dialog.getByLabel('Name of this address').fill('Kitchen'); await press('Save'); await closed(); await page.getByText('Gouraud Street, Saad building').waitFor()
    // The same phone, written another way, is asked about.
    await page.goto(`${BASE}/admin/customers`); await page.getByRole('button', { name: 'Add a customer' }).click(); await dialog.getByLabel('Name', { exact: true }).fill('Nazih'); await dialog.getByLabel('Phone', { exact: true }).fill('+961 3 123456'); await press('Save'); await dialog.getByRole('alert').filter({ hasText: 'Em Nazih Restaurant (C-00001)' }).waitFor(); await dialog.getByRole('button', { name: 'Save anyway' }).waitFor(); await press('Cancel')
    await page.getByLabel('Search', { exact: true }).fill('00961 3123456'); await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.waitForURL(/q=/); await page.getByText('Customers: 1').waitFor(); await page.getByRole('link', { name: 'Em Nazih Restaurant' }).waitFor()
  })
  await check('a price list for a group: a percentage, and a price of its own for a box', async () => {
    await page.goto(`${BASE}/admin/price-lists`); await page.getByRole('button', { name: 'Add a price list' }).click(); await dialog.getByLabel('Name', { exact: true }).fill('Restaurants'); await dialog.getByLabel('Percent off').fill('10'); await dialog.getByLabel('For everyone in the group').selectOption({ label: 'Restaurants' }); await press('Save')
    await page.getByRole('button', { name: 'Add a price', exact: true }).waitFor(); list = last(); await page.getByRole('button', { name: 'Add a price', exact: true }).click(); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); await dialog.getByLabel('Sold by').selectOption({ label: 'Box of 12' }); await dialog.getByLabel('Price on the list').fill('99'); await press('Save'); await closed()
    await page.getByRole('row').filter({ hasText: 'OIL-2' }).getByText('$99.00').waitFor(); await shot('64-price-list')
    await page.goto(`${BASE}/admin/customers/${customer}`); await page.getByText('Their group has the price list Restaurants.').waitFor(); await page.getByLabel('Find an item').fill('OIL-2'); await page.keyboard.press('Enter'); const box = page.getByRole('row').filter({ hasText: 'Box of 12' }); await box.getByText('$99.00').waitFor(); await box.getByText('From their list').waitFor(); await page.getByText('With their discount').waitFor(); await shot('65-customer')
  })
  await check('customers come in from a spreadsheet, and one wrong row stops it', async () => {
    await page.goto(`${BASE}/admin/customers`); const upload = (text: string) => page.getByLabel('Upload the list').setInputFiles({ name: 'c.csv', mimeType: 'text/csv', buffer: Buffer.from(text) })
    await upload('Name,Phone\nHotel Albergo,01 339 797\nSomeone,03 123456'); await page.getByText('This phone is already Em Nazih Restaurant’s').waitFor(); assert.equal(await page.getByRole('link', { name: 'Hotel Albergo' }).count(), 0)
    await upload('Name,Phone,Groups,Town,Address\nHotel Albergo,01 339 797,Hotels,Beirut,Abdel Wahab Street\nفرن السلام,71 456 789,,Tripoli,Mina Road'); await page.getByRole('status').filter({ hasText: 'Customers from the file: 2 new, 0 changed, 0 the same.' }).waitFor(); await page.getByRole('link', { name: 'Hotel Albergo' }).waitFor(); await shot('66-customers')
  })
  return { customer, list, pages: { customer: `/admin/customers/${customer}`, priceList: `/admin/price-lists/${list}` } }
}
