# Erpello: rules for working in this repository

Erpello is an ERP for small and medium businesses, many companies on one app. It grows out of another shop's system.
The full brief is `ERPELLO-PROMPT.md`; the approved plan is `docs/PLAN.md`; why things are as they are is in `docs/decisions/`.

## Never
- **Yalla Haul (the source, `ecommerce-pro`) is a live business. Read it only.** Never commit, push, migrate or deploy to it, and never use its database, Worker, bucket, domains or secrets. If a command could reach any of them, stop and ask.
- Never put a secret in code, a log or the chat. Say which one to set and where.
- Never delete data, change production or add a paid service without asking.
- Never delete or loosen a test to make it pass.
- Never show made-up data. If something can't load, show an error.
- Never name Yalla Haul in the app, emails, receipts or test data (`npm run brand:check`).

## One company never reaches another
- Each company has its own database. `db` (lib/prisma.ts) is always the current company's, and `lib/company/current.ts` is the only place that decides which: the signed-in session, or `runAsCompany` for jobs. Never read a company from the browser. Private links (`/l/…`, the card gateway's messages) carry a signed company and go through `throughLink()` only (docs/decisions/025-links.md). The one exception is `/operator`, the page of the super admin, who runs Erpello: its own accounts, `requireOperator()` and `operatorLog()` in every route, and no company's records there (docs/decisions/004-operator.md). From there they can go into a client's company with a ticket of its own, and are then under every rule of a company's page (docs/decisions/009-super-admin.md).
- What a client has bought is `lib/modules.ts`. A module is a set of permissions, taken away in `getCurrentUser()`: check permissions, never modules. The super admin has every module. List a new module there when it works. Inside a module, `lib/features.ts` holds its parts, each on or off for one client: a new part of some size gets a line there, and asks `sees(user, …)` on a page, `requireFeature` in an API, `useFeature` in a browser component and `hasFeature` where something happens by itself (docs/decisions/033-features.md).
- A list or count of a company's people uses `ITS_PEOPLE` (lib/permissions.ts). Requests from a page send `shownCompany()`.
- Nothing about a company is kept in memory between requests, in a shared cache, or in a file path that code builds itself (use lib/files.ts). Scheduled work goes through `forEachCompany` (lib/company/jobs.ts).
- Every new module adds tests that try to reach company B's records, files and exports while signed in to A.

## The money and stock rules
1. The books are posted from the business records by the posting run. Running it twice posts nothing new.
2. Every entry balances. Closed months stay closed.
3. Triggers and constraints live only in SQL migrations. Never `prisma db push`; never edit a migration that ran.
4. Bills, payments, entries, stock takes and paid payrolls are voided or reversed, never edited or deleted.
5. Changes to stock, bills or cost happen in one transaction with the locks the source uses.
6. Money is whole cents, calculated on the server.
7. Every API method that changes data checks a permission and writes the activity log (`npm run backend:audit`).
8. A module moves with its database, API, screens and tests together. Copy and adapt; rewrite only for a reason, and say it.

## Screens
- Every text is a key in `lib/i18n/en.ts` and `ar.ts`. Never write text in a screen. Use start/end in CSS, never left/right.
- Brand files in `/brand` are used as they are. Main buttons are orange with ink text. Coloured text on white is #B83C08 or #1F5FBF. Flat: no gradients, no glass.
- A page is added to `lib/menu.ts` only when it works.
- Errors people see are `userError('some.key')`. Anything else is logged and answered with a general message.

## Working
- One module, one pull request, small commits. Before pushing: `npm run check`, `npm run test:db`, `npm run build:cloudflare`, `npm run e2e` (the last three need `TEST_DATABASE_URL`, a throwaway PostgreSQL on this machine).
- Stop after each phase of the plan, show what works and how to try it, and wait for the owner's OK.
- Say plainly what is not finished or not tested.
