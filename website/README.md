# The Impulse website, and the server in it

One Vercel project on one address. The pages (home, `/account/`, `/privacy/`, `/admin/`) are
built from this folder with Vite and TypeScript. The server, Impulse Cloud, is the code in
[`cloud/`](../cloud/README.md); `api/index.js` runs it here, and `vercel.json` says which
addresses go to it: `/v1/`, `/ai/`, `/admin/api/` and `/health`.

```bash
npm install
npm run dev        # http://localhost:5190; accounts need `npm run dev` in ../cloud as well
npm run build      # type-checks, then builds dist/
```

## Put it online

1. Vercel › **Add New** › **Project** › import `nate1029/ImpulseV2`.
2. **Project Name** `impulseide`; it becomes the address. **Root Directory** `website`.
   Everything else is in `vercel.json`. Two project settings have to stay as Vercel sets them:
   "Include files outside the root directory in the Build Step" on (the server is in `../cloud`),
   and Fluid compute on (an AI answer may take 5 minutes).
3. **Environment Variables**: the names and values in `cloud/.env`
   ([what each one is](../cloud/SUPABASE.md#6-the-servers-settings)), for **Production** only.
4. **Deploy**. From then on every push to `main` does it again. The build updates the
   database before the new version goes online; if anything fails, the old version stays.
5. Put the address into Supabase and Google: [SUPABASE.md](../cloud/SUPABASE.md), steps 2, 3 and 5.
6. Look at `/health`, `/v1/config`, then sign in with Google and with GitHub, and open `/admin/`.

A pull request gets a preview address of its own. It has none of the settings, so signing in
does not work there, and it never touches the real database.

## How sign-in works

- People sign in with **Google or GitHub**, through Supabase: one account for the website, the
  app and the admin console. There are no passwords here.
- The first request for credits (`/v1/me`) is also what adds a new person, so they show up in
  the admin console with their welcome credits.
- **The downloads appear only after signing in**, on `/account/`. This hides them; it does not
  lock them, because the installers are public files on GitHub Releases.
- **Which downloads:** the newest published release of `nate1029/ImpulseV2` that has installers.
  Publishing a release is all it takes; before the first one the page says it is on its way.

## What is where

| Path | What it is |
|---|---|
| `index.html`, `src/home.ts` | The home page and its sign |
| `account/`, `src/account.ts`, `src/member.ts` | The way in; then downloads, credits, contact |
| `src/auth/` | The sign-in card, and `accounts.ts`, the only file that knows Supabase and the server |
| `src/lib/release.ts` | Finds the newest release and its installers |
| `privacy/`, `markdown.ts` | The privacy page: the repository's `PRIVACY.md`, turned into HTML by the build |
| `public/admin/` | The admin console, plain files |
| `live/`, `src/live.ts`, `src/live/` | The live screen and its five designs; `live/remote/`, `src/remote.ts` its remote. Not linked anywhere: [docs/LIVE.md](../docs/LIVE.md) |
| `src/kit/welcome.ts`, `suggest.ts` | The feedback questions while signing up, and "Write it for me" |
| `api/index.js`, `vercel.json` | The server on this address |
| `src/lib/panel.ts`, `pixels.ts` | The large sign: 5 × 7 letters and small pictures |
| `src/lib/flip.ts`, `pictures.ts`, `signs.ts` | The finer sign in the footer |
| `src/demo/` | The running board (`uno.ts`, `scenes.ts`) and the parts shelf (`shelf.ts`) |
| `firmware/` | The demo sketches. Recompile with `arduino-cli compile -b arduino:avr:uno --output-dir /tmp/out firmware/fade`, copy the `.hex` into `src/demo/firmware/` and update its size in `scenes.ts` |

## The mark

`src/lib/mark.ts` is the only description of the logo's shape: the page, its animation
and the signs read it from there. `brand/` has it as plain SVG files. The dot makes
one lap of its loop on arrival, on hover and while something is working, and always
comes to rest in the original drawing.

## What the page may claim

Every number and result comes from the product: 91 parts, 240+ boards. No customers, quotes,
prices or benchmark scores until there are real, approved ones.

## Design

A flip-dot sign: rows of discs that turn over. Flat blocks of blue, white and near-black, in
the app's own colours: `#96c6f6` and `#407ccc` (its character field) and `#0c0c0d`. Schibsted
Grotesk; JetBrains Mono for code. With reduced motion the signs are still.
