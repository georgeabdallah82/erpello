import assert from 'node:assert/strict'
import { JOB_HEADER, jobPass } from '@/lib/job-pass'

// The books, as the owner of company A after the stock and buying checks; then the night job, through the Worker's own schedule.
type Sql = (query: string) => Promise<any[]>
type Check = (name: string, work: () => Promise<unknown>) => Promise<void>
export const BOOKS_PAGES = ['/admin/books', '/admin/books/entries']

export async function booksChecks({ BASE, page, check, shot, order, sql }: { BASE: string; page: any; check: Check; shot: (name: string) => Promise<void>; order: string; sql: Sql }) {
  await check('the books are brought up to date with a button, balance, and a second time adds nothing', async () => {
    await page.goto(`${BASE}/admin/books`); await page.getByText('No entries yet.').waitFor(); await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByRole('status').filter({ hasText: /New entries: \d+/ }).waitFor()
    const [{ debit, credit, n }] = await sql(`SELECT sum(debit)::int AS debit, sum(credit)::int AS credit, count(DISTINCT "entryId")::int AS n FROM "JournalLine"`); assert.ok(n > 2); assert.equal(debit, credit)
    const total = await page.getByRole('row').filter({ hasText: 'Total' }).textContent(); const amounts = total.match(/\$[\d,.]+/g); assert.equal(amounts[0], amounts[1]); await page.getByRole('row').filter({ hasText: 'Suppliers to pay' }).filter({ hasText: '$66.60' }).waitFor(); await shot('30-books')
    await page.getByRole('button', { name: 'Bring up to date' }).click(); await page.getByText('Already up to date.').waitFor()
  })
  await check('an entry shows both sides and leads to the delivery it came from', async () => {
    await page.getByRole('link', { name: 'Suppliers to pay' }).click(); await page.getByRole('heading', { name: 'Entries' }).waitFor(); await page.getByText('$60.00').waitFor(); await page.getByText('$6.60').waitFor()
    await page.getByRole('link', { name: 'Clear' }).click(); await page.getByRole('link', { name: 'Clear' }).waitFor({ state: 'detached' }); assert.equal(await page.getByLabel('Account', { exact: true }).inputValue(), ''); await page.getByText('Opening stock', { exact: true }).first().waitFor(); await shot('31-entries')
    await page.getByRole('link', { name: /^GR-\d+ \u00b7 Bekaa Mills$/ }).click(); await page.waitForURL(BASE + order)
  })
}

export async function nightJobChecks({ BASE, check, books }: { BASE: string; check: Check; books: Sql[] }) {
  await check('the night job updates every company’s books through the Worker’s schedule, and nobody else can start it', async () => {
    const pass = await jobPass(process.env.AUTH_SECRET, 'daily'), start = (headers: Record<string, string>) => fetch(`${BASE}/api/internal/daily`, { method: 'POST', headers })
    for (const headers of [{}, { [JOB_HEADER]: 'yes' }, { [JOB_HEADER]: pass.slice(0, -2) + '00' }, { [JOB_HEADER]: await jobPass(process.env.AUTH_SECRET, 'daily', Date.now() - 600_000) }] as Record<string, string>[]) assert.equal((await start(headers)).status, 403)
    const ran = () => Promise.all(books.map(async sql => JSON.parse((await sql(`SELECT value FROM "Setting" WHERE key = 'books.lastRun'`))[0]?.value ?? 'null')?.ranAt ?? '')), before = await ran()
    const res = await fetch(`${BASE}/__scheduled?cron=17+0+*+*+*`); assert.equal(res.status, 200, await res.text())
    let after = await ran(); for (let i = 0; i < 40 && after.some((at, k) => at <= before[k]); i++) { await new Promise(r => setTimeout(r, 250)); after = await ran() }
    after.forEach((at, k) => assert.ok(at > before[k], `company ${k + 1} was updated`))
  })
}
