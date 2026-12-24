# Set up Supabase (accounts and database)

About 30 minutes, once. Supabase holds the accounts and the database. People
sign in with Google or GitHub; there is no email sign-in, so no mail service,
no SMTP and no codes.

`<ref>` is your project's id (in its dashboard address) and `<cloud>` is where
Impulse Cloud runs, for example `https://impulse-ide-cloud.onrender.com`.

## 1. The project

1. <https://supabase.com/dashboard> › **New project**. Pick the region nearest
   to the server that runs Impulse Cloud (`render.yaml` says Singapore, which
   suits a project in Mumbai or Singapore), and keep the database password.
2. Nothing to create by hand: the server makes its tables when it starts, with
   row level security on, so the public key cannot read them.

## 2. Google

1. <https://console.cloud.google.com/auth/overview> › **Get started**: app name
   `Impulse`, audience **External**.
2. **Clients** › **Create client** › **Web application**. Authorized redirect
   URI: `https://<ref>.supabase.co/auth/v1/callback`.
3. **Branding**: home page `https://impulse-ide.vercel.app`, privacy policy
   `<cloud>/privacy/`, and the domains of both under **Authorized domains**.
   Leave the logo empty: a logo makes Google review the app first.
4. **Audience** › **Publish app**. Until then only the test users you list can
   sign in. If the button is grey, hover over it: Google says what is missing.
5. Supabase › **Authentication** › **Sign In / Providers** › **Google**: switch
   it on, paste the client ID and secret, save.

## 3. GitHub

1. <https://github.com/settings/developers> › **OAuth Apps** › **New OAuth
   App**. Homepage: the website. Authorization callback URL:
   `https://<ref>.supabase.co/auth/v1/callback`.
2. **Generate a new client secret**.
3. Supabase › the same page › **GitHub**: switch it on, paste both, save.

## 4. Email off

On the same page switch **Email** off. The server refuses any account that did
not come from Google or GitHub anyway.

## 5. Where people may be sent back to

Supabase › **Authentication** › **URL Configuration**:

- **Site URL**: `<cloud>`
- **Redirect URLs**:
  - `<cloud>/**` (the account page and the admin console)
  - `<website>/**` (people sign in on the website too; see [WEBSITE.md](../docs/WEBSITE.md))
  - `http://127.0.0.1:*/**` (the desktop app, which listens on a port of its own
    for the few seconds a sign-in takes)

## 6. The server's settings

Set these where Impulse Cloud runs (Render › the service › **Environment**), or
in `cloud/.env` on your computer. Never put them in the repository.

| Name | Where it is |
|---|---|
| `DATABASE_URL` | Supabase › **Connect** › **Transaction pooler** (port 6543), with your password in it. Not the direct address (`db.<ref>.supabase.co`): that one is IPv6 only, which Render cannot reach |
| `SUPABASE_URL` | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Supabase › Project Settings › API keys: the public key |
| `SUPABASE_SERVICE_ROLE_KEY` | the same page: the secret key |
| `ADMIN_EMAILS` | your Google or GitHub address; it becomes the admin at its first sign-in |
| `OPENAI_API_KEY` and/or `ANTHROPIC_API_KEY` | Impulse's own keys, which pay for everyone's requests: set a spending limit at the vendor too |
| `IMPULSE_CLOUD_URL` | `<cloud>` |

## 7. Check it

1. `<cloud>/v1/config` shows `"supabase": { "url": … }`.
2. `<cloud>/sign-in/?next=/admin/`: sign in, and the admin console opens.
3. In the app: **Sign in** › Google, then GitHub.
