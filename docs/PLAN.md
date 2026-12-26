# Erpello: the plan (Phase 0)

**Status: approved on 26 December 2026.**

Source studied: `ecommerce-pro`, commit `20c590df`, read only. Nothing was pushed, changed or deployed there, and none of its live services were contacted.

## 1. The short version

- **The ERP is worth moving, not rewriting.** In a throwaway copy, every check I ran passed (section 2).
- **Give each company its own database.** I agree with your approach. See [decision 001](decisions/001-tenancy.md).
- **Some accounting is wrong or missing in the source.** The largest gaps: the POS charges no VAT, and pound cash differences never reach the books. We should fix these while moving, not copy them (section 3).
- **The source is public on GitHub.** Anyone can read Yalla Haul's code. I suggest making it private.

## 2. What I checked

All on a throwaway copy with a throwaway local database.

| Check | Result |
|---|---|
| Lint, types, backend audit | Pass (the audit also prints many warnings about missing activity-log calls) |
| Unit tests | 2,267 pass |
| Database tests | 319 pass, in 55 files |
| All 64 migrations on an empty database | Pass; tables match the Prisma schema |
| Cloudflare build | Pass. It needs a database address set, even for building |
| Browser tests, dependency security audit | **Not run** |
| Real Neon, R2, email, payments, Android app | **Not tested** |
| Old commits, for leaked passwords or keys | **Not checked.** A simple search of the current files found none |

Size: 143 database models, 124 admin pages, about 100,000 lines of app code and 28,600 lines of tests.

## 3. Problems to fix while moving

I read each of these in the code. The pounds problem I also reproduced with a live test.

### Affects the books or tax

| # | Problem | Proposal | Phase |
|---|---|---|---|
| 1 | **The POS charges no VAT.** Every sale is saved with tax 0 | Work out VAT per line on the server, print it, post it | 3 |
| 2 | **Pound cash is missing from the books.** An LBP 1,000,000 petty-cash payment and an LBP 3,000,000 shortage posted nothing; the same kind of record in dollars posted correctly | Post it at the exchange rate in force at that moment | 4 |
| 3 | **Customer invoices don't reduce stock or record cost of goods.** Profit and stock are wrong for a wholesaler who sells by invoice | Invoice lines that name a product deliver stock and post cost, once, even if the invoice came from an order | 3 |
| 4 | **Unpaid staff orders are owed in the books but not on the customer's account.** The two totals can disagree | One path for anything a customer owes, with a test that both agree | 3 |
| 5 | **Staff orders and draft orders take the tax amount from the browser.** This breaks your rule 6 | Work it out on the server | 3 |
| 6 | **Dates use world time (UTC).** A sale at 1 am in Beirut lands on the previous day, sometimes the previous month | Use the company's time zone everywhere | 1, then each module |
| 7 | **Selling a gift card is not recorded as money owed to the customer**, only spending it is. Coins have the same gap | See section 5 | 3–4 |

### Limits that matter for other companies

| # | Limit | Proposal | Phase |
|---|---|---|---|
| 8 | Chart of accounts is fixed; no screen adds an account | Allow adding, renaming and switching off; protect the accounts the posting run needs | 4 |
| 9 | One bank account only | Several bank and cash accounts | 4 |
| 10 | Suppliers are one block of settings, matched by name, at most 300 | A proper suppliers table | 2 |
| 11 | All tills sell from one shop location | A location on each register | 3 |
| 12 | One average cost per product, not per size or colour | Your choice (question 7) | 2 |
| 13 | Customers and staff share one table, and every customer needs an email (fake ones are made up) | Customers get their own table, email optional | 1–3 |
| 14 | Amounts fit up to about 21 million in the main currency. Pounds would overflow | Books in USD at launch; pounds stay as a payment currency | 1 |
| 15 | Payroll has no NSSF, income tax or end-of-service | Your choice (question 8) | 4 |
| 16 | The posting run rereads almost everything each time | Fine for small companies; measure, then improve | 4 |

## 4. Module map

**Keep** = move with its tests, translate, restyle. **Simplify** = move the useful part. **Remove** = not copied.

Your list is close. Corrections are in the last column.

| Area | Keep | Simplify | Missing from your list, or wrong |
|---|---|---|---|
| Home | Dashboard, notifications, notices, team chat, approvals, staff time, my payslips | | Missing: my profile, staff activity, saved views. **Team chat uses the store's live chat engine**, so that engine must stay |
| Sales | Orders, drafts, edits, returns, invoices, packing slips, deliveries and drivers | Delivery areas and prices, without online checkout | Missing: driver link page, order tags and notes, stock reservations |
| POS | Everything you listed | | Missing: gift cards, store credit, coins and codes at the till (section 5) |
| Stock | Everything you listed | Categories, without web pages. Files, for product photos and documents | Missing: cost-change history |
| Buying | Everything you listed | | No landed cost (freight, customs) found. That's a new feature, not a move |
| Money in | Everything you listed | Areeba payment, set up per company | Invoice, quote and payment pages open by private link, so they stay public |
| Accounting | Everything you listed | | Missing: running costs, profit report, weekly finance report. "Chart of accounts" is only a fixed list today |
| People | Everything you listed | | Custom roles are a settings block, at most 30: make them a table |
| Customers | Customers, segments, price lists | **Wholesale inquiries** | Inquiries arrive from the public store's form. Without it nothing fills them: staff would enter them by hand |
| System | Everything you listed | Reports without website traffic. Health without store checks | Missing: email log, failed-email retry, webhooks and API keys |

**Remove**, besides your list: online cart recovery, refill reminders, back-in-stock alerts, flash sales, occasions, quantity deals, bundles, redirects, policies, searches, live visitors, sales-channel publishing, the liquid glass appearance and the website checklist. Also the one-time repair scripts and `db:push`.

About 30 of the 143 models go, all belonging to removed features.

**The mock store.** About 2,600 of the 3,031 lines in `lib/prisma.ts` are fake data. All of it goes. With no database, Erpello shows an error page.

**Android routes.** Of 19 mobile routes, I'd keep those for sign-in, dashboard, orders, deliveries, drivers, stock, staff catalogue, payments, notifications and wholesale. Bundles, navigation, searches and unfinished checkouts go with their features. The old app can't sign in to Erpello unchanged: it will need to choose a company.

## 5. Coupons, gift cards, coins and wallet

| | What depends on it | Recommendation |
|---|---|---|
| **Store credit** (wallet) | POS payment, returns and exchanges, refunds, the books | **Keep.** Returns need it |
| **Coupons** | Order totals, POS (also offline), returns, payment results, customer history, bundles, flash sales, influencers, invites, rewards, win-back | **Simplify.** Keep percent and fixed-amount codes for staff orders and the POS. Drop the online-only kinds |
| **Gift cards** | Products, POS sale and payment, orders, returns, refunds, deliveries, import and export, the books | **Simplify.** Sell and spend at the POS and on staff orders, off by default. Add the missing posting and a history per card |
| **Loyalty coins** | POS earning and payment, returns, refunds, customer page, the books | **Remove for launch.** The value customers are owed is not recorded correctly, and this belongs with the rewards you're leaving behind |

Order matters. I'd move the POS complete with coins first, get its tests passing, then remove coins in a separate pull request. Its tests would go with it. **That is removing tests, so I need your explicit yes** (question 5).

## 6. Main dependencies and risks

| Risk | What I'll do |
|---|---|
| **The posting run reads almost every module**, so the books can't be moved alone | Bring the full ERP database in Phase 1, and the books engine with its tests in Phase 2. Accounting screens stay in Phase 4. This differs a little from "one module at a time, with its database" |
| **Protections exist only in SQL**: 49 triggers, 34 functions, 81 check rules | Replay the 64 migrations, remove store tables, then make one clean starting migration. Accept it only if an automatic comparison shows both databases identical. The full comparison must include seed rows |
| **One company's data reaching another** | Decision 001. Two test companies from Phase 1 |
| **200 of 296 test files read the source code as text**, so renaming or translating breaks them | Update them to check the same rule in the new place, and list each change in the pull request |
| **Arabic is large work.** About 1,450 error messages and nearly all admin and POS screens are English in the code; about 400 style lines assume left-to-right | Translation base in Phase 1, then each module in both languages. CI refuses new hard-coded text |
| **Permission check looks at a whole file, not each action**, and doesn't cover POS or mobile routes | Extend `backend-audit.mjs` to each action and to those routes |
| **The workflows touch Yalla Haul's production** (12 of 13) | Copy none as they are. Rewrite the checks and deploy; rewrite backups in Phase 6; drop data-deletion and theme repairs |
| **"Yalla Haul" appears in code, cookies, emails and 47 test files** | CI fails on the name, domain, email or phone, except in the original prompt and docs that describe the source |
| **Browser offline sales** can be lost or sent to the wrong company | Company in the storage; test switching company with sales waiting |

## 7. Order of work

The owner's longer list of modules, and where each item would go, is in `docs/MODULES.md` (proposed, not approved yet).

Each line is about one pull request. Every one must pass lint, types, unit tests, database tests, backend audit and the Cloudflare build. I stop after each phase.

**Phase 1, foundation**
1. `CLAUDE.md`, `SETUP.md`, clean project, CI, and the "Yalla Haul" check.
2. Small trial inside a real Worker: many company databases, memory, wake-up time. **If it fails, I stop and tell you.**
3. ERP database: the clean starting migration and the proof.
4. Control database, company resolver, update script, two test companies. Mock store gone.
5. Sign-in, two-step login, roles, users, activity log.
6. Brand, English and Arabic, menu.
7. Company settings: name, logo, country, currency, time zone, VAT number.
8. Deploy to `workers.dev`.

**Phase 2, stock and buying:** products and categories; locations, transfers and stock takes; batches and labels; suppliers and purchase orders; books engine; bills, payments and supplier returns; average cost and stock value.

**Phase 3, selling and POS:** customers and price lists; VAT calculation; orders, drafts and edits; deliveries; returns; invoices, quotes, credit notes and statements; online payment; POS; POS offline; coupons, gift cards and coins clean-up.

**Phase 4, accounting and payroll:** chart of accounts and journal; month close and VAT; bank and cash accounts; budgets and assets; forecast and month-end pack; payroll and staff time; approvals; reports.

**Phase 5, many companies:** sign-up, setup wizard, opening balances, plans and limits, full isolation tests.

**Phase 6, launch:** landing page, demo company, backups with a tested restore, monitoring, security review.

## 8. What I'll need from you for Phase 1

Nothing yet. After you approve, `SETUP.md` will give each step in simple words:

- A Cloudflare account on Workers Paid (**$5 a month minimum**), ideally separate from Yalla Haul's.
- A new Neon account or organisation. Free is enough to build.
- New secrets, typed by you into GitHub and Cloudflare. **Never in this chat.**
- Later: a domain, and an email service. **Emails such as password resets can't go to customers until you own a domain.**

On the `workers.dev` address, the ERP and POS share one address, with the POS at `/pos`. They split once you have the domain.

## 9. Questions

Reply "agree to all", or list only the numbers you'd change.

**Needed before Phase 1**

1. **Separate database per company:** do you approve decision 001, including roughly $7–15 a month for each active company?
2. **Main currency:** is it fine if every company keeps its books in USD at launch, and takes USD and LBP? *I suggest yes.*
3. **Signing in:** one address for everyone (`app.erpello.com`), where one person can belong to several companies? *I suggest yes.* The other choice is an address per company.
4. **Customer login:** customers use private links for invoices, quotes and payments, with no account to sign in to? *I suggest yes*, because you're leaving out the store login.
5. **Coupons, gift cards, coins, wallet:** do you accept section 5, including removing coins and their tests?
6. **The database first:** may I bring the whole ERP database in Phase 1 (section 6, first row)?

**Needed before later phases**

7. **Cost per size or colour (Phase 2):** do variants of one product cost you different amounts? *I suggest cost per variant*, because it's hard to change once real companies have data.
8. **Payroll (Phase 4):** should Erpello calculate NSSF, income tax and end-of-service? *I suggest launching without them, stated clearly, and adding them later with a Lebanese accountant.*
9. **VAT (Phase 3):** do shelf prices usually include VAT? *I suggest a setting per company, with "included" as default.* An accountant should confirm the rounding and pound amounts on receipts.
10. **Invoices and stock (Phase 3):** should an invoice take stock out when it's issued, unless it came from an order already delivered? *I suggest yes.*
11. **Online payment (Phase 3):** is Areeba the only provider for now, with each company using its own Areeba account? *I suggest yes.*
12. **Arabic documents (Phase 3):** do you want 123 or ١٢٣, and one language per document or both together? *I suggest 123, one language, chosen per customer.*

**About Yalla Haul**

13. **Will Yalla Haul move to Erpello one day?** If so, I'll keep its record numbers and history easy to import. Nothing would be moved now.
14. **Can you make `ecommerce-pro` private?** Only you should do this. Check first that nothing you use depends on it being public. If it stays private later, I'd need access to keep copying from it.
