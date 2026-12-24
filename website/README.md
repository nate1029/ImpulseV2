# The Impulse website

What Impulse is, a board to try in the page, sign-in, the downloads and the account page.
A static site (Vite and TypeScript); accounts and credits come from Impulse Cloud.

```bash
npm install
npm run dev        # http://localhost:5190
npm run build      # type-checks, then builds dist/
```

## How sign-in works

- People sign in with **Google or GitHub**, through the same Supabase project as the app and
  the admin console, so it is one account everywhere. There are no passwords here.
- The page asks Impulse Cloud for credits at `/v1/…` **on its own address**; `vercel.json`
  passes those four routes on. The cloud needs no cross-site rules for that. The first
  request (`/v1/me`) is also what adds a new person to the cloud, so they show up in the
  admin console with their welcome credits.
- **The downloads appear only after signing in**, on `/account/`. Their links are in a file
  that is loaded only then. This hides them; it does not lock them, because the installers
  are public files on GitHub Releases.
- Admins get a link to the admin console, which stays on the cloud's own address.

## Switch on real sign-in

Until this is done the site is built as a labelled **preview**: either button lets people in,
nothing is saved, and the downloads work.

1. Supabase > Authentication > URL Configuration > **Redirect URLs**: add
   `https://<this site>/**`. Without it Supabase sends people somewhere else after signing in.
2. In `vercel.json`, change `buildCommand` to `npm run build` (this removes
   `VITE_PREVIEW_ACCOUNTS=1`), and remove the `X-Robots-Tag` header when search engines may
   list the site.
3. Deploy, sign in once with each of Google and GitHub, and look for yourself in the admin
   console.

No keys are kept here: the build asks Impulse Cloud for Supabase's public address and key.

## Change one thing

| What | Where |
|---|---|
| The release people download | `src/lib/release.ts`: version, repository, and `usesAccount: true` once the app signs in with an Impulse account |
| Impulse Cloud's address | the `destination` in `vercel.json`; the code reads it from there |

## What is where

| Path | What it is |
|---|---|
| `index.html`, `src/home.ts` | The home page and its sign |
| `account/`, `src/account.ts`, `src/member.ts` | The way in; then downloads, credits, contact |
| `src/auth/` | The sign-in card, and `accounts.ts`, the only file that knows Supabase and the cloud |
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
