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
  up in the app are counted, not named. Someone new is announced 20 seconds
  after signing up at the latest: until then the name may still be on its way.
- **Stars:** only GitHub, never by hand: repository `nate1029/ImpulseV2` (`cloud/src/stars.js`,
  `website/src/lib/release.ts`). GitHub names the people behind the stars only
  to requests with a token. With `GITHUB_TOKEN` set, the server asks every 10
  seconds and the names show. Without it, the tablet asks for the bare number
  about once a minute and a new star is from "Someone new".
- The page asks `/v1/live` every 4 seconds.

**To get the names:** GitHub › Settings › Developer settings › Personal access
tokens › Fine-grained tokens › Generate. Choose "Public repositories (read-only)"
and no permissions. Put it into Vercel › the project › Settings › Environment
Variables as `GITHUB_TOKEN`, for Production only, and redeploy.

## People who register on paper

They live in their own table, `paper_entry`, with who added them and when. They
have no account, so the admin console's numbers and `"user"` never contain them;
only the live screen counts both together, and the remote's list shows both.

## Change it

| What | Where |
|---|---|
| A design | `website/src/live/<name>.ts`; the parts they share are in `kit.ts` |
| Order, waiting, changing designs | `website/src/live.ts` |
| The scan codes | `website/src/live/codes.ts`: made for two addresses, make them again when one changes |
| Settings and their limits | `cloud/src/live.js`, `website/src/remote.ts` |
