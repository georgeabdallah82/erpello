# Decision 001: how each company's data is kept separate

**Status: approved on 26 December 2026.** Prices and limits were read from the official Neon and Cloudflare pages that day (links at the end).

## Recommendation

**One Neon project, holding one PostgreSQL database, for each company. Plus one small control database.**

This is your preferred approach, with one detail added: a whole Neon *project* per company, not many databases inside one project. Neon recommends the same for products like this one.

The added detail matters because Neon restores a whole project branch, not one database inside it. With separate projects, we can take company A back to yesterday without touching company B, and a busy company doesn't slow the others.

## The options

| | A. Project per company (recommended) | B. One project, a database per company | C. One shared database |
|---|---|---|---|
| Separation | Strongest. A query on A's connection cannot return B's rows | Same at query level, but shared computer | Depends on every query having the right company filter |
| Change to existing code | Moderate: connections, caches, links, files, jobs | Same as A | Very large: about 140 tables, 89 places with raw SQL, 49 triggers, 34 database functions, unique keys, counters and locks |
| Worst mistake | Opening the wrong connection. One place to protect and test | Same as A | One forgotten filter anywhere shows another company's books |
| Restore one company | Simple | Hard: the restore covers everyone | Very hard |
| One company is very busy | Others not affected | Others slow down | Others slow down |
| Database updates | Run once per company; needs a careful script | Same as A | Run once |
| Limit | 100 projects on Launch, 1,000 on Scale (can be raised) | 500 databases per branch | None that matters |
| Neon cost | Grows with each active company | Lowest of the separated options | Lowest |

C is rejected because it rewrites the most valuable and best-tested part of the system. B is a possible fallback if cost matters more than separate restores.

## What it would cost

These are my estimates from the published prices, not quotes. "Active" assumes the smallest computer (0.25 CU), awake 10 hours a day, 26 days a month. Real use must be measured.

| | Neon Launch | Neon Scale |
|---|---|---|
| Price per CU-hour | $0.106 | $0.222 |
| One active company (65 CU-hours) | about $6.90 a month | about $14.40 a month |
| One quiet company, woken once a day | about $0.07 a month | about $0.13 a month |
| Storage | $0.35 per GB a month | $0.35 per GB a month |
| Restore history | up to 7 days | up to 30 days |
| Projects | 100 | 1,000 |

- History for restores costs $0.20 per GB of changes a month on top.
- **10 active companies: about $70 a month on Launch, plus storage.** 50 would be about $345.
- Launch has no monthly minimum. Free gives 100 projects, but only 6 hours of restore history, so it suits building and testing, not real companies.
- Cloudflare Workers Paid costs $5 a month minimum for the whole product. The free plan allows only 10 ms of processing per request, which is too small for this app.
- **So your price per company must cover roughly $7–15 of database cost.** At about 90 companies we must move to Scale, or ask Neon about its plan for platforms.
- Scale's price per hour is about double. That jump should be in your pricing from the start.

Cloudflare Hyperdrive is not used: it allows 100 databases per account on the paid plan. The app connects with Neon's own driver, as the source does today.

## How it would work

**The control database** holds companies, sign-in identities (email, password, two-step login), which person belongs to which company, plans, database update status, and when each company's next job is due. It holds no business records. Each company's connection string is encrypted.

**Finding the company.** Always on the server, in one place:

1. Signed-in pages and APIs: from the signed session. It is checked against the control database, so removing a person takes effect.
2. Company web addresses, if we add them later: from the host name, and it must match the session.
3. Private links to an invoice, quote or driver page: nobody is signed in, so the company is part of the **signed** link. Changing it breaks the signature.
4. Payment provider messages: a separate address per company, checked with that company's own secret.
5. Scheduled jobs: from the control database.

If no company is found, the request is refused. There is no default company.

**Roles and permissions** stay in each company's database. The same person can be an owner in one company and a cashier in another.

## What leaks today, and the fix

The source was built for one business, so none of these are faults there. In Erpello each would be.

| Found in the source | What could happen | Fix |
|---|---|---|
| `lib/prisma.ts`: one global database client | A's request uses B's database | A client per company, chosen only by the resolver |
| `lib/prisma.ts`: one transaction at a time for the whole Worker instance | A's long save makes B wait | Lock per company |
| `lib/prisma.ts`: shared "database is down" memory | A's outage blocks B | Keep it per company |
| `lib/admin-dashboard-data.ts`: dashboard cache with fixed names | **B sees A's sales figures** | Company in the cache key |
| `lib/live-chat/hub.ts`: one hub named `hub`, also used by **team chat** | **B's staff receive A's messages** | One hub per company, company in the signed ticket |
| `lib/shop-stock.ts`, `lib/edge-config.ts`, `lib/rate-limit.ts`: values kept in memory | Wrong shop location, settings or limits | Company in the key |
| `/api/media/[key]` and every R2 path | B opens A's file | A folder per company, checked on each read; private files need a session or signed link |
| R2 `ops/*.json` status files | Jobs skipped or mixed up | Per company, or in the control database |
| Sessions, app tokens and signed links carry no company | A's session or link is accepted by B | Company inside the signed data |
| `worker.ts` scheduled jobs | Run for one database only | Go through due companies in small batches; one failure doesn't stop the rest |
| POS offline storage in the browser | A sale made for A is sent to B after switching company | Company in the storage name and in each queued sale; the server refuses a mismatch |

## Updating every company's database

One script, run by CI:

1. Read the list of companies and each one's current version.
2. Update a test company first, then the rest in small batches.
3. **Stop at the first failure.** Companies already updated stay updated; the others stay as they were.
4. Report who is done, who failed and why, and who was not started. Running it again continues safely.

During an update some companies are on the old version and some on the new. So every change must work with both: first add, then switch the code, and remove old columns in a later release.

## Risks

- **Memory.** A Worker has 128 MB. I measured the source's database client with 10 open at once: each added about 2 MB. That was on ordinary Node, **not inside a Worker**. Phase 1 starts by repeating it there, with a limit on how many stay open.
- **First click after a quiet period.** A sleeping Neon database has to wake, so the first page is slower. I'll measure it in Phase 1. For a till this may matter; keeping one awake all month costs about $19 on Launch.
- **Neon's limit on creating projects quickly** was not confirmed. It matters only when many companies sign up at once.
- **Reports across companies** can't be one query. The control database will keep simple usage totals.
- **Sign-in depends on the control database.** It needs its own backups and alerts.

## How we will prove it

From Phase 1, automatic tests run with two companies, using the same record numbers in both. Signed in to A, they try to read and change B's data through pages, APIs, files, exports, private links, scheduled jobs, chat and offline sales. Each new module adds its own.

## Sources

- Neon plans: https://neon.com/docs/introduction/plans
- Neon, separating customers: https://neon.com/docs/guides/multitenancy
- Neon, databases per branch: https://neon.com/docs/manage/databases
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Workers prices: https://developers.cloudflare.com/workers/platform/pricing/
- Hyperdrive limits: https://developers.cloudflare.com/hyperdrive/platform/limits/

## Result of the trial (26 December 2026)

Run in a local Workers runtime with 30 company databases on PostgreSQL:

| Tried | Result |
|---|---|
| 300 requests over 30 companies, 20 at once | All answered, none from the wrong company |
| The same without a transaction lock | 76 of 100 hung, so each company has its own lock (`lib/prisma.ts`) |
| Memory | About 2 MB for each company in use. At most 6 are kept; the rest are closed. Stays flat after 100 companies |
| A new connection for each sign-in query | Hung under load, so each request has one small pool (`lib/control/db.ts`) |

**Not measured: Neon itself.** There was no Neon account to test with. Two things to check on the first real deploy: how long a company that has been quiet waits for its database to wake, and the same load test over Neon's own connection, which is a different path in the code from the one tested here.
