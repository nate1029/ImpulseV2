# The website and Impulse Cloud

The website is the side people see. Impulse Cloud is the server behind it and
behind the app, and the admin console. One account works in all three.

| | Website | Impulse Cloud |
|---|---|---|
| What | The public pages, sign-in, downloads, credits, contact | Accounts, credits, AI requests, the admin console, the full privacy policy |
| Code | `website/` | `cloud/` |
| Runs on | Vercel | Render, `https://impulse-ide-cloud.onrender.com` |

## How they meet

1. **Sign-in** happens on the website, with Google or GitHub, through the same
   Supabase project. People come back to the website's `/account/`.
2. **Credits, recent use and the contact form** ask the cloud at `/v1/config`,
   `/v1/me`, `/v1/usage` and `/v1/upgrade-request`. The browser asks the
   website's own address and Vercel passes those four on (`website/vercel.json`),
   so the cloud still answers no other site and needs no change.
3. **A new person** is added to the cloud's database by the first `/v1/me`, the
   same way as from the app. They appear in the admin console with their welcome
   credits, and their messages under **Requests**.
4. **Downloads** appear on `/account/` once someone is signed in. An old link to
   `/#download` leads there. This hides the links; the installers themselves are
   public files on GitHub Releases.
5. **The admin console** stays on the cloud's address. Admins see a link to it.
   They sign in there separately, and the website never gets admin rights.

The cloud's own `/account/` page keeps working. If the server is asleep or down,
the website, sign-in and downloads still work; only the credits wait.

## Switch on real sign-in

The website is built as a labelled preview until this is done: either button
lets people in, nothing is saved, the downloads are real.

1. Supabase › **Authentication** › **URL Configuration** › **Redirect URLs**: add
   `<website>/**`. On 2026-12-24 only the cloud and local addresses were allowed.
2. The same page, **Site URL**: it was still `http://localhost:3000`, where
   people end up when an address is not on the list. Set it as in
   [SUPABASE.md](../cloud/SUPABASE.md).
3. `website/vercel.json`: `buildCommand` becomes `npm run build`. Remove the
   `X-Robots-Tag` header when search engines may list the site.
4. Deploy, sign in once with Google and once with GitHub, and look for yourself
   in the admin console.

## Rules

- No keys in `website/`: the build asks the cloud for Supabase's public address
  and key.
- The website calls the four routes above and nothing under `/admin` or `/ai`.
- No prices or "buy" buttons: nothing is sold online yet.
- Before a commit: `cd website && npm ci && npm run build` passes.

## If something has to change

- **A new release:** `website/src/lib/release.ts`: version, repository, and
  `usesAccount: true` for the first version that signs in with an Impulse account
  (2.0.0-beta.3). Until then the page tells people that beta.2 does not.
- **The cloud gets a new address:** the `destination` in `website/vercel.json`
  (the website's code reads it from there), `impulse.cloudUrl` in `package.json`,
  `IMPULSE_CLOUD_URL` on Render, and Supabase's Site URL and redirect URLs.
- **The website gets a new address:** Supabase's redirect URLs,
  `IMPULSE_WEBSITE_URL` on Render, the home page and authorized domain in
  Google's Branding page, and the GitHub OAuth app's homepage.
