# The live screen

A page for a tablet that stays on: how many people starred the repository and
how many have an account, with the names of whoever came last. It is at
`/live/`. Nothing links to it and search engines are told to leave it out, but
it is not locked: anyone who has the address can open it.

## Use it

1. Open `https://impulseide.vercel.app/live/` on the tablet and tap once to fill
   the screen. It keeps the tablet awake.
2. Open `https://impulseide.vercel.app/live/remote/` on a phone and sign in with
   an **admin** account (admin console › Users › the person › role, or
   `ADMIN_EMAILS`). It stays signed in. Everyone else is turned away.

The remote has three parts:

- **Add:** people who register on paper. A name is enough; contact and what they
  wrote are optional and never leave the admin side.
- **People:** everyone who registered, accounts and paper together, with their
  contact and what they told us. Search, tick people off as done, remove a paper
  entry, download the list.
- **Screen:** which designs take turns and how often, how long the screen waits
  before it plays an extra animation, how long a new name stays large, and
  buttons to show a design or an extra at once.

## Where the numbers come from

- **People:** everyone in the `"user"` table (one account for the website and the
  app, so both are always in step) and the paper entries, counted together. Someone who signs
  up on the website shows with their first name (`live_name`), unless they
  switched it off on the account page; the sign-up card says so. People who sign
  up in the app are counted, not named: they show six seconds after signing up.
- **Stars:** only GitHub, never by hand. GitHub calls `POST /v1/live/github` the
  moment someone stars `nate1029/ImpulseV2` or takes the star back, with their
  public name (`cloud/src/stars.js`, table `star`). The call is signed; without the
  right signature nothing is counted.
- **Until GitHub is connected** the tablet reads the public number itself, about
  once a minute, and GitHub's answer can be another minute old: a new star is
  late, from "Someone new", and missed when it is taken back quickly.
- The page asks `/v1/live` every second, and every 4 seconds after an hour with
  nobody new. Close it when it is not in use: every question counts towards
  Vercel's monthly limit, which the app's server shares.
- A new name is in the row at the bottom at once. The large animation follows at
  once too, or after at most 4.5 seconds when another name is still large (a
  round number is celebrated to the end).

## Connect GitHub, once

Only the owner of the repository can do this, and it needs no redeploy. The
address and the secret are on the remote: **Screen › Stars from GitHub**.

1. Open `https://github.com/nate1029/ImpulseV2/settings/hooks/new`.
2. **Payload URL:** the address from the remote.
3. **Content type:** `application/json`.
4. **Secret:** the secret from the remote.
5. **Let me select individual events:** tick **Stars**, untick **Pushes**.
6. **Add webhook.** GitHub calls at once and the remote says "Connected".

Not connected after that? GitHub › the webhook › Recent Deliveries shows our
answer: 401 means the secret is not the one on the remote. The secret is made
from `SUPABASE_SERVICE_ROLE_KEY`, so after changing that key, copy it again.

`GITHUB_TOKEN` is not used any more. Since 2026 GitHub lists who starred only
for keys that may also change the repository, which this server should not hold.
Remove it from Vercel, and delete the token on GitHub, if they were made.

## People who register on paper

They live in their own table, `paper_entry`, with who added them and when. They
have no account, so the admin console's numbers and `"user"` never contain them;
only the live screen counts both together, and the remote's list shows both.

## Change it

| What | Where |
|---|---|
| A design | `website/src/live/<name>.ts`; the parts they share are in `kit.ts` |
| Order, waiting, changing designs | `website/src/live.ts` |
| How GitHub's calls are read | `cloud/src/stars.js` |
| The scan codes | `website/src/live/codes.ts`: made for two addresses, make them again when one changes |
| Settings and their limits | `cloud/src/live.js`, `website/src/remote.ts` |
