# The website and Impulse Cloud

Two separate things that only meet through links. Either one can change, be
rebuilt or go down without breaking the other.

| | Website | Impulse Cloud |
|---|---|---|
| What | The public pages and the downloads | Sign-in, accounts, credits, contact, admin, AI |
| Code | `website/` only | `cloud/` only |
| Runs on | Vercel, `https://impulse-ide.vercel.app` | Render, `https://impulse-ide-cloud.onrender.com` |

## What the website does

1. **Sign in / Account** links to `https://impulse-ide-cloud.onrender.com/account/`.
   People who are not signed in get the sign-in page first and then come back.
2. **Need more credits** links to the same page; the contact form is on it.
3. **Privacy** links to `https://impulse-ide-cloud.onrender.com/privacy/`.
4. The download section keeps `id="download"`: the account page links to it.
5. Plain links, no pop-ups or iframes: the cloud pages refuse to be framed.

Keep the cloud address in one constant, so a new address is one edit.

## What the website never does

- No sign-in form, Supabase client or call to `/v1/…` of its own. The cloud does
  not answer other sites, on purpose.
- No keys or passwords. The website needs none.
- No prices or "buy" buttons: nothing is sold online yet.

## Bringing the website's code into this repository

Copy the `website/` folder in one commit that touches nothing else. Do not merge
or pull the whole of `Meet-1010/Impulse-IDE-v2`: the two repositories share no
history, and that one still has the old cloud server, with the old sign-in.

Before the commit: `git status` lists only `website/`, and
`cd website && npm ci && npm run build` passes.

## If something has to change

- **The website gets a new address:** set `IMPULSE_WEBSITE_URL` on Render, and
  update the home page and authorized domain in Google's Branding page.
- **The cloud gets a new address:** the website's constant, `impulse.cloudUrl` in
  `package.json`, `IMPULSE_CLOUD_URL` on Render, and Supabase's Site URL and
  redirect URLs.
