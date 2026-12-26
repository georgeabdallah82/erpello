# 002: The starting database, and what was written new

Date: 26 December 2026. Status: done in Phase 1.

## One starting migration instead of 64

A new company would otherwise replay the source's 64 migrations, including the tables of an online store Erpello doesn't have. `prisma/migrations/20261226000000_baseline` creates the final result at once.

It was allowed only after proof. One database was made from the source's 64 migrations, with the store's 34 tables then removed. Another was made from the new migration. `scripts/compare-databases.mjs` compared them:

| | Compared | Different |
|---|---|---|
| Tables | 109 | 0 |
| Columns | 1,076 | 0 |
| Constraints | 253 | 0 |
| Indexes | 300 | 0 |
| Triggers | 49 | 0 |
| Functions | 34 | 0 |
| Enums | 23 | 0 |
| Starting rows (accounts, counters, approval rules) | all | 0 |

The comparison was itself tested: with one trigger switched off, it reported it. `tests/db/schema.dbtest.ts` keeps checking that the triggers work.

`User` lost its password and 2-step columns: they are in the control database. `CoinTransaction` stays until the POS has moved with its tests (Phase 3), as agreed.

## Written new, and why

| What | Why it was not copied |
|---|---|
| Sign-in, sessions, reset | One person can belong to several companies, so sign-in lives outside any company. The rules are the source's: 2-step for everyone, 12-hour shifts, each code once, limits on tries. |
| Adding people | The owner used to type a password for staff. Now the person chooses their own from a one-use link, so nobody else knows it. |
| Custom roles | A table, not a list inside a setting, so a role someone has can't be deleted. The limit of 30 roles is gone. |
| Top bar, menu, look | The source's were tied to the store and used a glass style; the brand is flat, and everything had to work right to left. |
| Backend audit | The source's looked at a whole file, so one guarded method hid an unguarded one. It now checks every method of every route, and the rules that keep companies apart. |
| Mock store | Removed. A database that is down shows an error. |

## Source tests that did not come along

Tests of store pages, and tests that read the text of files that no longer exist (for example the source's sign-in route). What they protected is now checked by running it: `tests/db/people.dbtest.ts` and `scripts/e2e/phase1.ts`. One transaction test was dropped because it covered a fallback for Prisma Accelerate, which Erpello doesn't use. Every other test of the moved code came along. Tests of modules still to come move with their module.
