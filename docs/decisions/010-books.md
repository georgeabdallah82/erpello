# The books engine: what differs from the source

Kept from the source: the books are worked out from the business records by a posting run; each record has a key, and only the difference from what it already posted is posted; one lock for the ledger; closed months stay closed; the database refuses an entry that doesn't balance or a change to one.

- **Only what Erpello records today is posted**: stock counts and changes, and deliveries. The plan (section 5) was to bring the whole engine at once, because the source's reads fifteen kinds of record. Here each module brings its own posting and finder (`lib/accounting.ts`, `lib/accounting-sync.ts`) with its tests. The source's postings for orders, tills, invoices, assets and payroll are not lost: they come with those modules, which would have had to change them anyway (VAT at the POS, stock on invoices, pounds, coins).
- **A delivery posts as soon as it is received**: stock and VAT to reclaim against "Suppliers to pay". The source posted the bill, which it made in the same step. Bills come next and take over the same document key (`purchase:<receipt>`), so nothing is posted twice.
- **Opening stock is the owner's**, not a gain. In the source someone typed its value into an opening entry.
- **Stock with no cost is said, not skipped in silence.** It is listed on the page, and posted once when a cost is filled in, at that cost.
- **A day is the company's own**, not UTC (docs/PLAN.md, problem 6). An entry for a closed month is dated today and keeps the day it belongs to in `lateFrom`; the source wrote that in the text, in English.
- **The run asks the database what is missing** and writes 200 entries at a time, where the source loaded every record and wrote entries one by one.
- **An entry with no lines is refused** by the database too. The balance rule looked at lines only.
- **The books are kept for every company**, with the Accounting module or not, so whoever gets it later finds them complete. The module only opens the pages.
- **Every night** the Worker's schedule (`wrangler.jsonc`) asks `/api/internal/daily`, with a pass signed with `AUTH_SECRET` and good for five minutes. One company's failure doesn't stop the others and shows in the Worker's logs.

Not here yet: entries by hand, closing a month, reports and adding accounts (Phase 4), and the opening bank and cash balances (with the bank accounts). A cost typed wrong when stock was counted stays in the books until entries by hand exist. The night job goes through all companies in one go; with many clients it will need to be split.
