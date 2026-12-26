# What you need to do yourself

Do these once, in this order. It takes about 40 minutes. Nothing here touches Yalla Haul: use new projects and new keys for everything.

**Never paste a secret into the chat.** They go only into GitHub: your `erpello` repository, **Settings → Secrets and variables → Actions → New repository secret**.

## 1. Two random keys

Make two different long random passwords (40 characters or more) in your password manager. Use letters and numbers only.

| Secret name in GitHub | What it does |
|---|---|
| `AUTH_SECRET` | Signs people's sessions. If you change it, everyone signs in again. |
| `DATA_ENCRYPTION_KEY` | Protects each company's database address and the 2-step login keys. **If you lose it, nobody can open any company.** Keep a copy in your password manager. |

## 2. Neon (the databases)

1. Go to neon.com and sign in. The Free plan is enough to try Erpello. Before a real company uses it, move to a paid plan; the plan (`docs/PLAN.md`) has the cost.
2. Make a **new project** called `erpello-control`. Pick the region nearest to Lebanon (Frankfurt).
3. Press **Connect**, copy the address that starts with `postgresql://`, and save it in GitHub as the secret `CONTROL_DATABASE_URL`.
4. Make **another new project** for your first company, for example `erpello-test-company`. You paste its address into your admin page in step 5, not in GitHub.

Every company gets its own Neon project. Don't use a Yalla Haul project for any of this.

## 3. Cloudflare (where Erpello runs)

A separate Cloudflare account for Erpello is the safest choice, because then no Erpello key can reach Yalla Haul.

1. Turn on **Workers Paid** ($5 a month). Real companies need it: the free plan stops requests that take a little work.
2. Open **R2** and turn it on. Make a bucket named exactly `erpello-files`. Leave it private.
3. Open **Workers & Pages**. Copy the **Account ID** on the right into the secret `CLOUDFLARE_ACCOUNT_ID`.
4. Click your picture → **My Profile → API Tokens → Create Token → Edit Cloudflare Workers**. Limit it to the Erpello account. Save it as the secret `CLOUDFLARE_API_TOKEN`.

## 4. First deploy

1. Merge the pull request into `main`. GitHub runs every check, then puts Erpello online. Watch it under **Actions**. While a secret is missing it deploys nothing and tells you which one.
2. In Cloudflare, open the Worker called `erpello` and copy its address. It ends in `.workers.dev`.
3. In GitHub, on the same page as the secrets, open the **Variables** tab and add `APP_URL` with that address, without a `/` at the end. Without it, links use `https://erpello.erpello.workers.dev`.

## 5. Your admin page, and your first company

1. In GitHub: **Actions → Companies → Run workflow**. Choose *link to my own admin page*, type your email, and run it.
2. Open the finished run. The last lines have your link. It works once, for 24 hours. Open it, choose a password, sign in, and scan the picture with an authenticator app on your phone. Save the backup codes.
3. From now on your admin page is your Erpello address with `/operator` at the end. Lost your password or phone? Do steps 1 and 2 again.
4. Press **Add a company**. Fill in its name, its owner's name and email, and the address of its new, empty Neon project. Tick *This is my own test company* for yours.
5. Send the owner the link it shows. They choose a password and sign in at your Erpello address, without `/operator`.

For each next company: make a new Neon project and press **Add a company** again. Erpello refuses a database that is already used or not empty.

**An owner who is locked out:** press **New link** next to their company. Their own staff are helped by the owner, in Settings → Users and roles.

## Later

- **Domain.** Buy `erpello.com`. We then connect `app.erpello.com`.
- **Email.** Needs the domain. Until then Erpello shows links for you to send yourself.
- **Areeba.** Each company needs its own Areeba account, when online invoice payment arrives.
- **Backups.** Neon keeps a short history. A daily copy outside Neon is part of Phase 5; before then, keep only test data in Erpello.

## Running it on a computer (for a developer)

Node 22 and PostgreSQL 16. Copy `.env.example` to `.env`, fill it in, load it (`set -a; . ./.env; set +a`), then `npm install`, `npm run db:migrate`, `npm run company -- operator --email …`, `npm run dev`.
