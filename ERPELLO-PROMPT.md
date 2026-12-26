# Build Erpello from the Yalla Haul ERP

You are the lead engineer for **Erpello** (Arabic: **اي ار بي ايللو**), a new ERP product. This repo is new. Most of the ERP already exists inside another project of mine, Yalla Haul. Your job is to bring that ERP into this repo as its own product, not to rewrite it from zero.

## Source and target

- **Source, READ ONLY:** `https://github.com/georgeabdallah82/ecommerce-pro` (Yalla Haul: online store + admin + POS + Android app). Clone it next to this repo, at `../ecommerce-pro`, if it isn't there. Read its `README.md`, `AGENTS.md`, `PRODUCTION-OPS.md`, `lib/admin-areas.ts`, `prisma/` and `docs/erp-*.md` first.
- **Target:** this repo. All changes happen here.

Yalla Haul is a live business. Never commit, push, migrate or deploy to it. Never use its database, Cloudflare Worker, R2 bucket, domains or secrets. If a command could reach any of them, stop and ask me.

## What Erpello is

An ERP for small and medium businesses in Lebanon and the region: retail, wholesale and distribution. It covers stock, buying, selling, POS, accounting and payroll. English and Arabic, USD and LBP. I plan to offer it to many companies, so each company's data must be fully separate.

## What to bring over

Check this list against the source code and tell me if anything is missing or wrong.

| Area | Modules |
|---|---|
| Home | Dashboard, notifications, team notices, team chat, approvals, staff time, my payslips |
| Sales | Orders (entered by staff), draft orders, order edits, returns, invoices, packing slips, deliveries and drivers |
| POS | Registers, shifts, cash counts, USD/LBP with the rate locked per sale, receipts, returns and exchanges, voids, manager PIN, on-account sales, offline mode, day report |
| Stock | Products, variants, collections (as product categories), bulk prices, custom fields, locations, transfers, stock takes, batches and expiry, reorder list, barcode labels, average cost and stock value |
| Buying | Suppliers, purchase orders, supplier returns, supplier bills and payments, repeat bills, supplier statements |
| Money in | Customer accounts, invoices, quotes, repeat invoices, credit notes, statements, reminders, online invoice payment, transfer proof |
| Accounting | Double-entry books, chart of accounts, journal, month close, VAT summary, bank reconciliation, budgets, fixed assets, cash forecast, month-end pack |
| People | Payroll, advances, commission, payslips, users, roles and permissions |
| Customers | Customers, segments, price lists, wholesale inquiries |
| System | Activity log, two-step login, re-authentication, settings, tax, import and export, health |

## What to leave behind

The public store and its cart and checkout, customer store login, theme editor, navigation, blog, pages, SEO, reviews, questions, wishlist, store AI assistant and live chat, visitor analytics, ad pixels and conversion events, influencers, invites, rewards, win-back, push campaigns, newsletter, `shopify-theme/`, `shopify-import/` and AliExpress components.

- Remove these carefully: some are tied into orders, pricing, the POS and the posting run (coupons, gift cards, loyalty coins, wallet). For each one, show me what depends on it, and recommend keep, simplify or remove.
- `lib/store-identity.ts` takes the business name from the theme. Move company name, logo, country, currency and time zone into a proper Company settings page.
- `lib/prisma.ts` has a built-in mock store with fake products, orders and users for when the database is unavailable. **Remove it completely.** An ERP must show an error, never fake data.
- Leave out the Android app for now, but keep the API routes it uses working so it can come later.

## Rules that must survive the move

These are the most valuable part of the existing system. Do not weaken any of them.

1. The books are posted from business records by the posting run (`lib/accounting-sync.ts`). Running it twice posts nothing new.
2. Every journal entry balances, and closed months stay closed.
3. Many protections are **database triggers and constraints that exist only in the SQL migrations**, not in the Prisma schema. Never use `prisma db push`. If you want to squash migrations, first prove that both databases end up with the same tables, triggers, functions, indexes and constraints.
4. Bills, payments, journal entries, stock takes and paid payrolls are voided or reversed, never edited or deleted.
5. Stock, bill and cost changes happen in one transaction, with the existing locks.
6. Money is whole cents (integers), never floats. Prices, tax and totals are always worked out on the server.
7. Every admin route that changes data checks permissions. Keep `scripts/backend-audit.mjs` and extend it.
8. Bring over the tests for each module you move, including `tests/db`. Never delete or loosen a test to make it pass.

## Separate data for each company

The current system assumes **one business**: unique keys, document counters, settings, locks and triggers all depend on that. Adding a `companyId` to around 140 tables and every raw SQL query would be a big, risky change.

My preferred approach is **one PostgreSQL database per company**, plus a small control database for companies, sign-up, plans and which database belongs to whom. Check this against Neon's and Cloudflare's current docs, limits and prices. Then write a short decision note in `docs/decisions/001-tenancy.md` that compares it with a shared database, and wait for my approval.

If we go with it:
- Find the company from the host name or the signed-in session on the server, never from something the browser sends.
- Check every global, module-level cache, R2 path, cron job, queue and session. The source has a global Prisma client and module-level caches that would **leak one company's data to another**. Key them by company or remove them.
- Write tests that try to read company B's data while signed in to company A, through pages, APIs, files, exports and scheduled jobs.
- Provide a script that runs migrations on every company's database, stops safely on failure and reports the result.

## Stack and hosting

Keep the source's stack: Next.js (App Router) on Cloudflare Workers with OpenNext, TypeScript, Prisma, PostgreSQL on Neon, R2, Cron Triggers, GitHub Actions, deploy on push to `main`. Read the docs of the installed versions before changing framework code.

Everything must be new for Erpello: Worker name, R2 bucket, Neon project, secrets, `AUTH_SECRET`, `DATA_ENCRYPTION_KEY` and email sender. Planned addresses: `erpello.com` (website), `app.erpello.com` (ERP) and `pos.erpello.com` (POS). I may not own the domain yet, so make it work on the `workers.dev` address first. Go through every file in `.github/workflows/` before copying it, because several of them touch Yalla Haul's production.

## Brand

The brand files are in `/brand`; start with `brand/README.txt`. Use those files as they are and never redraw the logo.

- Ink `#1D1D22`, Orange `#FF6A2B`, Blue `#5B9DF5`, Ice `#CFE1FB`, Mist `#F2F2F4`, White.
- Main buttons are orange with **ink** text. White text on orange or blue is too hard to read. For colored text on white, use `#B83C08` or `#1F5FBF`.
- Font: Sora, 600 for headings and buttons, 400 for the rest. Arabic: IBM Plex Sans Arabic.
- Clean, calm and flat. Dense tables must stay easy to read. No glass effects or gradients.
- No "Yalla Haul" name, logo, color, email, phone number or link anywhere in the app, emails, receipts, PDFs or seed data. Add a check to CI that fails if one appears.

## Arabic

The admin and the POS look English-only in the source. Build proper translation and right-to-left support from the start: no hard-coded text in new or moved screens, logical CSS properties, and correct Arabic invoices, receipts and statements. I'll review the Arabic wording.

## Work in phases

Stop after each phase, show me what works and how to try it, and wait for my OK.

- **Phase 0, plan.** No app code. Study the source, then write `docs/PLAN.md` with: the module map (keep, simplify, remove), dependencies and risks, the tenancy note, the order of work, and your questions for me.
- **Phase 1, foundation.** The app runs here with Erpello branding, its own database, sign-in, roles, Company settings, the menu, English and Arabic, and CI. The store code and the mock data are gone.
- **Phase 2, stock and buying.** Products to supplier bills, with average cost.
- **Phase 3, selling and POS.** Orders, returns, invoices, customer accounts and the till.
- **Phase 4, accounting and payroll.** Books, VAT, bank, budgets, assets, payroll, approvals.
- **Phase 5, many companies.** Sign-up, company setup wizard (country, currency, VAT, chart of accounts, opening balances, product import), users per company, plans and limits, and the isolation tests. The tenancy decision from Phase 0 must already shape Phases 1 to 4.
- **Phase 6, launch.** Landing page, demo company with clearly fake data, backups and a tested restore, monitoring and a security review.

Billing is later. Don't build payments for subscriptions until I choose a provider.

## How to work

- Move one module at a time, with its database, API, screens and tests together. Copy working code and adapt it. Rewrite only when there's a reason, and tell me the reason.
- Work in small commits on a branch, with a pull request per module. Lint, types, unit tests, database tests, backend audit and the Cloudflare build must pass before merging.
- Never put secrets in the code or in the chat. Tell me which ones to set and where.
- Create `CLAUDE.md` with these rules, and `SETUP.md` with every step I have to do myself, in simple words.
- Ask before you delete data, change production, or add a paid service.
- Tell me honestly what isn't finished or tested. Don't call a phase done if something is failing.

**Start with Phase 0 now.** Give me the plan and your questions, and don't write app code until I approve it.
