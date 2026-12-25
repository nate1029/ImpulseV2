# Impulse Cloud

The server behind Impulse's accounts and credits: sign-in
(Google or GitHub, through Supabase Auth), the credit ledger and plans, the AI
gateway that pays for every user's requests from Impulse's own keys, and the
admin console's API. One [Hono](https://hono.dev) app (`src/app.js`) on Postgres.
Online it runs inside the website's Vercel project, on the website's address
(`website/api/index.js`); the pages, the admin console's included, are in `website/`.

| Path | What |
|---|---|
| `/ai/v1/messages` | The AI gateway: Anthropic's Messages API, authenticated with an Impulse session, charged in credits |
| `/v1/config`, `/v1/me`, `/v1/models`, `/v1/usage`, `/v1/plans`, `/v1/upgrade-request` | What the app reads about the account |
| `/v1/feedback`, `/v1/live-name` | A few words from someone who signed up; whether the live screen may show their first name |
| `/v1/live` | What the live screen shows: numbers, first names people agreed to, its settings. Open to anyone |
| `/v1/live/github` | GitHub calls this when someone stars the repository; the signature is checked ([LIVE.md](../docs/LIVE.md)) |
| `/admin/api/*` | The console's API and the live screen's remote (admins only, changes audited) |

## Run it on your computer

You need Node 22+ and a Postgres (Homebrew: `brew install postgresql@16`, or
Docker: `docker run -p 55432:5432 -e POSTGRES_USER=impulse -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16`).

```bash
cd cloud
npm install
cp .env.example .env          # DATABASE_URL and the three SUPABASE_ values: see SUPABASE.md
npm run dev                   # migrates, then serves http://localhost:8787
cd ../website && npm install && npm run dev   # the pages, http://localhost:5190
```

With `OPENAI_API_KEY` set, the GPT models work locally
(and cost real money, so keep `dailyBudgetUsd` low). Without any vendor key
you can still exercise the whole flow with the stand-in Anthropic API:

```bash
node scripts/fake-anthropic.js          # http://127.0.0.1:8799
# .env: ANTHROPIC_BASE_URL=http://127.0.0.1:8799  ANTHROPIC_API_KEY=anything
node --env-file=.env scripts/seed-demo.js   # demo users and usage for the console (local databases only)
```

Point the desktop app at it from the repository root:

```bash
IMPULSE_CLOUD_URL=http://localhost:8787 npm run dev
```

Every address in `ADMIN_EMAILS` becomes an admin once it signs in with a
verified email; the console is at `/admin/`.

## The admin console

`/admin/` has these pages: **Overview** (users, active users, paid plans,
today's upstream spend against the daily cap, open requests, request
and cost charts, cost by model, top users), **Users** (search, plan, credits,
grants, suspend, sign out everywhere), **Requests** (messages from the
contact button: give credits or decline), **Feedback** (what people wrote,
who they are and whose words they were; download as a spreadsheet), **Settings** (welcome
credits, credits per dollar and markup, each plan's name, credits per period,
refill period in hours or a calendar month, price and models; the enabled and
default models; rate limit and daily budget; maintenance mode and an
announcement; "This server" lists what is configured) and the **Audit log**.

To reach it:

1. Add your address to `ADMIN_EMAILS` (comma-separated) in the server's
   environment (Vercel › the project › Settings › Environment Variables; the
   `.env` file for a local server) and restart or redeploy.
2. Open `/admin/` on the website and sign in with that address: Google or
   GitHub.
3. You land on the console. The role is granted on that first sign-in
   and stays; signing out and back in is not needed later. Admin writes carry
   an `x-impulse-admin` header and a same-origin `Origin`, and every change is
   written to the audit log.

Locally, with Postgres on `127.0.0.1:55432` and `cd cloud && npm run dev`,
and the website's `npm run dev`, that is `http://localhost:5190/admin/`.

## Credits and refills

Each plan has an allowance per period (`monthlyCredits`) and a period:
`periodHours` for plans that refill every few hours, or empty for a calendar
month. The defaults give the **Free** plan 25 credits every 5 hours plus the
200 welcome credits that never expire; **Pro** and **Max** refill monthly. A
refill happens lazily, on the first request after the period ends (an hourly
plan's clock then restarts from that request); nothing runs on a schedule.
Unused plan credits do not roll over; a small overdraft from a request that
cost more than was left is repaid from the next refill. The app shows "refills
in 2 h 10 min" for hourly plans and the date for monthly ones. Change any of
this on the Settings page.

## Tests

```bash
cd cloud && npm test
```

`test/` runs against a scratch database (`TEST_DATABASE_URL`, default
`postgres://impulse@127.0.0.1:55432/impulse_test`), **dropping and recreating
its `public` schema** each run, with a fake Anthropic API on a local port. GitHub
runs the same suite for every pull request (`.github/workflows/check.yml`).

## Routing: one Impulse AI

People never see a model name. Before each turn the app calls
`POST /v1/route` with the kind of work (`agent`, `plan`, `debug`, `ask`,
`summary`) and how many times that turn has already failed (`escalate`); the
server answers with the model to use, chosen from the admin console's
**Routing** table among the models this server can serve on the account's
plan. The defaults are the cheapest model that does the job per kind, with
`gpt-5.5` as the escalation step. A vendor without a key is never chosen.

## Deploy

1. **[SUPABASE.md](SUPABASE.md)**: accounts, the database and the server's
   settings.
2. **Vercel**: [website/README.md](../website/README.md). A push to `main` puts
   the website and the server online together; the build updates the database
   first (`npm run migrate`) and stops if a setting is missing.
3. **The app's copy of the address** is `"impulse": { "cloudUrl": "https://…" }`
   in the root `package.json`. `IMPULSE_CLOUD_URL` overrides it in development.

One AI answer can take at most 5 minutes there, and one request can carry 4 MB.

## How credits work

- 1 credit = 1 cent of Anthropic's list price for the request (input, output,
  cache reads and cache writes), multiplied by the **markup** setting; every
  charge rounds up to at least a thousandth of a credit, so no request is free.
- New accounts get **welcome credits** (200). Plans: Free 100 credits a
  month, Pro 1,500 ($20), Max 6,000 ($60); Fable 5.1 needs Pro or Max. All of
  it is editable in the console's Settings without a deploy.
- Plan credits are spent first and refill each monthly period (unused ones
  don't roll over); bonus credits (welcome, granted, bought) never expire. A
  request that costs more than what is left runs the plan a little negative,
  repaid at the next refill.
- Nothing is sold online yet. The contact button in the app and on `/account/`
  sends a message to the console, where an admin gives credits. Plans are set by
  hand on the user's page.

## Guards

Sessions are bearer tokens (the app stores its token encrypted with the OS
credential store). The app signs in at Supabase in the browser and gets back a
one-time code on `127.0.0.1` that only it can redeem (PKCE). Accounts that did
not come from Google or GitHub are refused. Admin writes need an
`x-impulse-admin` header and a same-origin `Origin`, and every change is in the
audit log. The gateway forwards known request fields only, refuses server-side
tools, caps `max_tokens`, limits requests to 4 MB and 40 a minute per user,
pauses for everyone when the day's upstream spend reaches the daily budget,
and never shows users an error about Impulse's own key.
