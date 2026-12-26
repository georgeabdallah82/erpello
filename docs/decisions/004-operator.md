# The admin page of whoever runs Erpello

`/operator` lists every company, adds one, turns one off or on, and makes a new link for a locked-out owner.

- **A separate kind of account**, in its own table with its own cookies. A company's owner can make reset links for their people; if the operator were one of those people, such a link would open every company. Only `npm run company -- operator` (or Actions > Companies) makes an operator, with a link that works once, for 24 hours.
- **The one place where a company is named by the browser.** Everywhere else it comes from the signed-in session. Here an operator picks it by id, so every route under `app/api/operator` calls `requireOperator()` first and writes `operator_log`. The audit fails when one doesn't, and when a company's page uses the operator's functions.
- **The page itself opens no company's records.** (Changed: the operator can now go into a client's company, see 009-super-admin.md.) The page reads only the control database. Two things touch a company's own database: setting up a new, empty one, and checking that an email really belongs to an owner before making a link. An operator's link for an owner could still be opened by the operator, so the link is always written in the log.
- **Changes ask for the password or code again**, every 10 minutes. The sign-in itself lasts 4 hours.
- **A new company is all or nothing.** The migrations are bundled into the app (`scripts/bundle-schema.mjs`) and run in one transaction, with Prisma's own list of what ran, so `db:migrate` continues from there. A test compares the result with what `prisma migrate` makes. A migration that cannot run inside a transaction (`CREATE INDEX CONCURRENTLY`) would break this; that test fails first.
- **Off means off at the next click**, for everyone in that company. Nothing is deleted. Its database still gets updates, so it isn't behind when it comes back.
- **Not built:** making the Neon project itself (needs a Neon key), more than one level of operator, and deleting a company.
