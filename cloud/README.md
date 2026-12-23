# Impulse Cloud

The server behind Impulse's accounts and credits: sign-in
(Google or GitHub, through Supabase Auth), the credit ledger and plans, the AI
gateway that pays for every user's requests from Impulse's own keys, and the
admin console. One [Hono](https://hono.dev) app (`src/app.js`) on Postgres, deployed
on Vercel with zero configuration from `src/index.js`; `public/` is served as
static files.

| Path | What |
|---|---|
| `/sign-in/` | The web sign-in page, for the admin console |
| `/account/` | The signed-in person's page: credits, recent use, contact |
| `/admin/` | The admin console: overview, users, requests, settings, audit log |
| `/ai/v1/messages` | The AI gateway: Anthropic's Messages API, authenticated with an Impulse session, charged in credits |
| `/v1/config`, `/v1/me`, `/v1/models`, `/v1/usage`, `/v1/plans`, `/v1/upgrade-request` | What the app reads about the account |
| `/admin/api/*` | The console's API (admins only, audited) |

## Run it on your computer

You need Node 22+ and a Postgres (Homebrew: `brew install postgresql@16`, or
Docker: `docker run -p 55432:5432 -e POSTGRES_USER=impulse -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16`).

```bash
cd cloud
npm install
cp .env.example .env          # DATABASE_URL and the three SUPABASE_ values: see SUPABASE.md
npm run dev                   # migrates, then serves http://localhost:8787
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

`/admin/` has five pages: **Overview** (users, active users, paid plans,
today's upstream spend against the daily cap, open requests, request
and cost charts, cost by model, top users), **Users** (search, plan, credits,
grants, suspend, sign out everywhere), **Requests** (messages from the
contact button: give credits or decline), **Settings** (welcome
credits, credits per dollar and markup, each plan's name, credits per period,
refill period in hours or a calendar month, price and models; the enabled and
default models; rate limit and daily budget; maintenance mode and an
announcement; "This server" lists what is configured) and the **Audit log**.

To reach it:

1. Add your address to `ADMIN_EMAILS` (comma-separated) in the server's
   environment (Vercel › Settings › Environment Variables for production; the
   `.env` file for a local server) and restart or redeploy.
2. Open `<cloud URL>/sign-in/?next=/admin/` and sign in with that address:
   Google or GitHub.
3. You land on `/admin/`. The role is granted on that first sign-in
   and stays; signing out and back in is not needed later. Admin writes carry
   an `x-impulse-admin` header and a same-origin `Origin`, and every change is
   written to the audit log.

Locally, with Postgres on `127.0.0.1:55432` and `cd cloud && npm run dev`,
that is `http://localhost:8787/sign-in/?next=/admin/`.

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
its `public` schema** each run, with a fake Anthropic API on a local port. CI
runs the same suite against a Postgres service (job "Impulse Cloud").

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
2. **Where it runs**: Render (`render.yaml` at the root; the desktop app's
   `cloudUrl` points there today), Google Cloud Run ([DEPLOY.md](DEPLOY.md)) or
   Vercel (root directory `cloud`, function duration 300 s; run
   `npm run migrate` against the database first, since the function never
   changes the schema). The container is `Dockerfile`; it migrates the database
   when it starts. Keep the server and the database in one region: each AI
   request makes several database queries before the first token streams.
3. **Point the app at it**: `"impulse": { "cloudUrl": "https://…" }` in the
   root `package.json`, then ship a release. `IMPULSE_CLOUD_URL` overrides it in
   development.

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
tools, caps `max_tokens`, limits requests to 6 MB and 40 a minute per user,
pauses for everyone when the day's upstream spend reaches the daily budget,
and never shows users an error about Impulse's own key.
