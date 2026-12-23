# Supabase Migration Plan

Replace Better Auth with Supabase for auth. Keep AI gateway, credits,
learning and admin APIs — only the auth seam changes. Clean start (no
existing user migration).

## Executor rules

- Stage files by name. Never stage `.impeccable/hook.cache.json`.
- Leave the six other modified files (agent.js, systemPrompt.js, esp32sim/index.js, renderer.js, verify.js, vibe/index.js) untouched.
- No push, no deploy. Commits only when the plan says.
- No real AI model calls in tests.
- The plan file (`docs/plans/supabase-migration.md`) is untracked. Use `use_worktree: false` (share this checkout).
- After Task 9 (package.json edit), run `cd cloud && npm install` and stage `package-lock.json` if it is tracked.
- Run `cd cloud && npm test` after Commit 1 and after Commit 2.
- After Commit 3, run the whole IDE jest suite (`npx jest`), not only account.test.js. The IPC contract test reads channel names.
- Cloud tests need a local Postgres: `docker run -d --name impulse-test-pg -p 55432:5432 -e POSTGRES_USER=impulse -e POSTGRES_DB=impulse_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17`
- **Cloud gate grep** (must find zero hits after Commit 2): `grep -rE "config\.(secret|email[^s]|google|github|testLogin)|better-auth|/api/auth|codeFor|email\.js|desktop\.js" cloud/src cloud/scripts cloud/test`
- **IDE gate grep** (must find zero hits after Commit 3): `grep -rE "signUpEmail|resetPassword|requestPasswordReset|pkcePair|status\.auth[^o]|start: 'signup'|start: 'forgot'" src/main/services/cloud src/main/ipc/cloudHandlers.js src/main/preload.js src/renderer/vibe/account.js`

## Prerequisites (user does manually)

1. Create a Supabase project
2. Dashboard > Authentication > Email Templates: include `{{ .Token }}` in Magic Link and Confirm signup
3. Dashboard > Authentication > Providers: enable Google + GitHub (Client ID/Secret)
4. Dashboard > Authentication > URL Configuration — add redirect URLs:
   - `https://YOUR_DOMAIN/sign-in/` (web sign-in OAuth callback + desktop provider_done return)
   - `https://YOUR_DOMAIN/admin/` (admin console)
   - Site URL: `https://YOUR_DOMAIN` (the cloud origin — Supabase compares redirectTo against this)
5. Dashboard > Settings > Auth: enable email confirmations
5b. Dashboard > Authentication > Email: OTP length = 6, OTP expiry = 600 s (10 minutes)
6. Project Settings > Database: copy pooler connection string (Transaction mode, port 6543) as `DATABASE_URL`
7. Project Settings > API: copy `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
8. **Email limits**: Supabase built-in mailer: ~4 emails/hour free tier. Configure custom SMTP under Authentication > SMTP Settings for production.

## Environment variables after migration

```
DATABASE_URL=postgres://postgres.xxx:password@aws-0-region.pooler.supabase.com:6543/postgres
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE_KEY=eyJ...
IMPULSE_CLOUD_URL=https://impulse-cloud.vercel.app
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
ADMIN_EMAILS=you@example.com
IMPULSE_WEBSITE_URL=https://impulse-ide.vercel.app
```

Removed: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_*`, `GITHUB_CLIENT_*`, all `SMTP_*`/`GMAIL_*`/`BREVO_*`/`RESEND_*`/`EMAIL_FROM`.

---

## Commit 1: Cloud server migration

Tasks 1–10 all land in one commit. Tests pass after.

### Task 1 — Migrations

#### New file: `cloud/migrations/000_user.sql`

```sql
-- The "user" table that 001–004 reference via FKs.
-- Columns use Better Auth's exact quoted names so those FKs hold.
-- id is the Supabase auth.users UUID cast to text.
create table if not exists "user" (
  id text primary key,
  name text not null default '',
  email text not null unique,
  image text,
  "emailVerified" boolean not null default false,
  role text not null default 'user',
  banned boolean not null default false,
  "banReason" text,
  "banExpires" timestamptz,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
```

Note: `email unique` will 500 if a Supabase user is dashboard-deleted and
re-registers under a new UUID with the same email. Known trap; acceptable
for pre-launch.

#### New file: `cloud/migrations/005_supabase_cleanup.sql`

```sql
-- Drop Better Auth tables that no longer exist.
drop table if exists verification cascade;
drop table if exists session cascade;
drop table if exists account cascade;
drop table if exists desktop_code cascade;

-- RLS on every public table. The pg connection (owner role) bypasses RLS;
-- the Supabase anon key (PostgREST) is blocked from direct table access.
do $$
declare
  tbl text;
begin
  for tbl in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table %I enable row level security', tbl);
  end loop;
end $$;
```

### Task 2 — Auth shim: `cloud/src/auth.js` (full rewrite)

```js
import { getAccount } from './credits.js';

export function createAuth({ config, pool, settings, background = (p) => { p.catch(() => {}); } }) {
  const { url: supabaseUrl, serviceRoleKey } = config.supabase;
  const isAdmin = (email) => Boolean(email) && config.adminEmails.includes(String(email).toLowerCase());

  async function getUser(accessToken) {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { authorization: `Bearer ${accessToken}`, apikey: serviceRoleKey },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.id ? data : null;
  }

  async function upsertUser(supaUser) {
    const id = supaUser.id;
    const email = supaUser.email || '';
    const name = supaUser.user_metadata?.full_name
      || supaUser.user_metadata?.name
      || email.split('@')[0];
    const image = supaUser.user_metadata?.avatar_url || null;
    const emailVerified = !!supaUser.email_confirmed_at;
    const createdAt = supaUser.created_at ? new Date(supaUser.created_at) : new Date();
    const role = emailVerified && isAdmin(email) ? 'admin' : 'user';

    const { rows } = await pool.query(
      `insert into "user" (id, name, email, image, "emailVerified", role, "createdAt", "updatedAt")
       values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (id) do update set
         name = coalesce(nullif(excluded.name, ''), "user".name),
         email = excluded.email,
         image = coalesce(excluded.image, "user".image),
         "emailVerified" = excluded."emailVerified" or "user"."emailVerified",
         role = case when excluded.role = 'admin' then 'admin' else "user".role end,
         "updatedAt" = now()
       returning *, (xmax = 0) as _inserted`,
      [id, name, email, image, emailVerified, role, createdAt],
    );
    const user = rows[0];
    if (user._inserted && user.emailVerified) {
      background((async () => getAccount(pool, id, await settings.get()))());
    }
    if (user.emailVerified && isAdmin(email) && user.role !== 'admin') {
      await pool.query(`update "user" set role = 'admin' where id = $1`, [id]);
      user.role = 'admin';
    }
    delete user._inserted;
    return user;
  }

  return {
    api: {
      async getSession({ headers }) {
        const authHeader = headers instanceof Headers
          ? headers.get('authorization')
          : headers?.authorization || headers?.Authorization;
        if (!authHeader) return null;
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
        if (!token) return null;
        const supaUser = await getUser(token);
        if (!supaUser) return null;
        const user = await upsertUser(supaUser);
        return { user, session: null };
      },
    },
    admin: {
      async identities(userId) {
        const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
          headers: { authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
        });
        if (!res.ok) return [];
        const data = await res.json();
        return (data.identities || []).map((i) => i.provider);
      },
      async signOutUser(userId) {
        const { rowCount } = await pool.query(`delete from auth.sessions where user_id = $1::uuid`, [userId]);
        return rowCount;
      },
    },
  };
}
```

Note on `signOutUser`: Deletes from `auth.sessions` directly via the pg
pool (owner role bypasses RLS on auth schema). The Supabase admin API has
no direct "revoke all sessions by user id" endpoint. This works because
the pool connects as the project's postgres user, which has access to the
auth schema. The test fake Supabase doesn't serve this — it goes straight
to the pool, so the test harness covers it via the real test DB.

### Task 3 — Config: `cloud/src/config.js` (full rewrite)

```js
const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  const missing = [];
  if (!env.DATABASE_URL) missing.push('DATABASE_URL');
  if (!env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!env.SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY');
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) return { config: null, missing };

  const vercelURL = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const baseURL = (env.IMPULSE_CLOUD_URL || vercelURL || 'http://localhost:8787').replace(/\/+$/, '');
  const production = env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production';

  return {
    missing,
    config: {
      baseURL,
      production,
      databaseURL: env.DATABASE_URL,
      supabase: {
        url: env.SUPABASE_URL,
        anonKey: env.SUPABASE_ANON_KEY,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      },
      openai: {
        apiKey: env.OPENAI_API_KEY || '',
        baseURL: (env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/, ''),
      },
      anthropic: {
        apiKey: env.ANTHROPIC_API_KEY || '',
        baseURL: (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, ''),
      },
      adminEmails: list(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
      trustedOrigins: list(env.TRUSTED_ORIGINS),
      websiteURL: (env.IMPULSE_WEBSITE_URL || 'https://impulse-ide.vercel.app').replace(/\/+$/, ''),
    },
  };
}
```

### Task 4 — Update `cloud/src/app.js`

Targeted edits (read file first for exact lines):

1. Remove imports: `createMailer` from `'./email.js'`, `createDesktopHandoff` from `'./desktop.js'`, `getAccount` from `'./credits.js'`
2. Replace `onVerified` + `createAuth`:
   - Delete: `const onVerified = async (userId) => getAccount(pool, userId, await settings.get());`
   - Change: `createAuth({ config, pool, sendCode: ..., onVerified, background })` to `createAuth({ config, pool, settings, background: runInBackground })`
3. Delete: `const desktop = createDesktopHandoff(deps);`
4. Delete: `app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));`
5. Delete: `app.get('/desktop/complete', ...)` and `app.post('/desktop/token', ...)`
6. ~~Change page list~~ Keep `['admin', 'sign-in', 'desktop/done']` as-is — the loopback still redirects here.

### Task 5 — Delete files

- `cloud/src/email.js`
- `cloud/src/desktop.js`

Keep `cloud/public/desktop/done/` — the loopback still redirects here after sign-in.

### Task 6 — Update `cloud/src/migrate.js` (full rewrite)

```js
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export async function migrate({ pool, log = () => {} }) {
  await pool.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const files = (await fs.readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const { rowCount } = await pool.query('select 1 from schema_migrations where name = $1', [file]);
    if (rowCount) continue;
    const sql = await fs.readFile(path.join(MIGRATIONS, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw new Error(`${file}: ${error.message}`);
    } finally {
      client.release();
    }
    log(`Applied ${file}`);
  }
}
```

Update callers: `cloud/scripts/migrate.js` and `cloud/scripts/serve.js` — change `migrate({ config, pool })` to `migrate({ pool })`.

### Task 7 — Update `cloud/src/account-api.js`

`config()` endpoint (around line 50):

Old:
```js
return json({
  auth: { google: !!config.google, github: !!config.github, email: config.email.enabled, testLogin: !!config.testLogin },
  welcomeCredits: s.signupBonusCredits,
```

New:
```js
return json({
  supabase: { url: config.supabase.url, anonKey: config.supabase.anonKey },
  welcomeCredits: s.signupBonusCredits,
```

### Task 8 — Update `cloud/src/admin-api.js`

#### `user()` detail (around line 159): Replace Better Auth table queries

Old:
```js
const [accounts, sessions, ledger, usage, requests] = await Promise.all([
  pool.query(`select "providerId", "createdAt" from account where "userId" = $1`, [id]),
  pool.query(`select count(*)::int as n, max("updatedAt") as last from session ...`),
```

New:
```js
const [providers, ledger, usage, requests] = await Promise.all([
  auth.admin.identities(id),
```

In response: `providers: accounts.rows.map(...)` becomes `providers,` and `sessions: {...}` becomes `sessions: null,`.

#### `ban()` (around line 251):

Old: `if (banned) await pool.query('delete from session where "userId" = $1', [id]);`
New: `if (banned) await auth.admin.signOutUser(id).catch(() => {});`

#### `revokeSessions()` (around line 259):

Old: `const { rowCount } = await pool.query('delete from session...');`
New: `const count = await auth.admin.signOutUser(id);`
And: `return json({ revoked: count });`

#### `gateway.js:348`: replace `config.secret`

Old:
```js
  const userKey = (id) => createHmac('sha256', config.secret).update(`anthropic-user:${id}`).digest('hex').slice(0, 32);
```

New:
```js
  const userKey = (id) => createHmac('sha256', config.supabase.serviceRoleKey).update(`anthropic-user:${id}`).digest('hex').slice(0, 32);
```

#### `admin-api.js:274-276`: server status config keys

Old:
```js
          google: !!config.google,
          github: !!config.github,
          email: config.email.resendKey ? 'resend' : config.email.enabled ? 'log' : 'off',
```

New:
```js
          google: true,
          github: true,
          email: 'supabase',
```

### Task 9 — Update `cloud/package.json`

Remove from `dependencies`: `"better-auth"`, `"nodemailer"`.

### Task 10 — Test harness: `cloud/test/helpers.js` (full rewrite)

```js
import http from 'node:http';
import { createPool } from '../src/db.js';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';

export const BASE = 'http://localhost:8787';
const DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://impulse@127.0.0.1:55432/impulse_test';

export async function startFakeAnthropic() {
  const calls = [];
  const fake = {
    calls,
    usage: { input_tokens: 1200, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500, output_tokens: 300 },
    reply: null, url: '', close: () => {},
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    calls.push({ url: req.url, headers: req.headers, body });
    if (req.headers['x-api-key'] !== 'test-anthropic-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }));
      return;
    }
    const custom = fake.reply?.(body);
    if (custom?.status) { res.writeHead(custom.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(custom.json)); return; }
    const usage = custom?.usage || fake.usage;
    const message = { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } };
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_test' });
      res.end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'Hello from the fake API.' }], stop_reason: 'end_turn', usage }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'request-id': 'req_test' });
    const events = custom?.events || [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello ' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'from the fake API.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } },
      { type: 'message_stop' },
    ];
    for (const event of events) {
      if (event === 'hang') return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      await new Promise((r) => setTimeout(r, 2));
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return fake;
}

export async function startFakeOpenAI() {
  const calls = [];
  const fake = {
    calls,
    usage: { input_tokens: 10000, input_tokens_details: { cached_tokens: 8000 }, output_tokens: 300, output_tokens_details: { reasoning_tokens: 100 }, total_tokens: 10300 },
    reply: null, url: '', close: () => {},
  };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    calls.push({ url: req.url, headers: req.headers, body });
    if (req.headers.authorization !== 'Bearer test-openai-key') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: 'invalid_api_key' } }));
      return;
    }
    const custom = fake.reply?.(body);
    if (custom?.status) { res.writeHead(custom.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(custom.json)); return; }
    const usage = custom?.usage || fake.usage;
    const served = `${body.model}-2026-03-05`;
    const message = { type: 'message', id: 'msg_test', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Hello from the fake API.', annotations: [] }] };
    const response = { id: 'resp_test', object: 'response', model: served, status: 'completed', output: [message], usage };
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'req_openai_test' });
      res.end(JSON.stringify(response));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'req_openai_test' });
    const events = custom?.events || [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [], usage: null } },
      { type: 'response.output_item.added', output_index: 0, item: { ...message, status: 'in_progress', content: [] } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'Hello ' },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: 'from the fake API.' },
      { type: 'response.output_item.done', output_index: 0, item: message },
      { type: 'response.completed', response },
    ];
    for (const event of events) {
      if (event === 'hang') return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      await new Promise((r) => setTimeout(r, 2));
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${server.address().port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
  return fake;
}

export async function startFakeSupabase() {
  const users = new Map();
  const server = http.createServer(async (req, res) => {
    if (req.url === '/auth/v1/user' && req.method === 'GET') {
      const token = (req.headers.authorization || '').replace('Bearer ', '');
      const user = users.get(token);
      if (!user) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{"error":"invalid_token"}'); return; }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(user)); return;
    }
    const adminMatch = req.url?.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (adminMatch) {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ identities: [{ provider: 'email' }] })); return; }
      if (req.method === 'PUT') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); return; }
    }
    if (req.url === '/auth/v1/logout' && req.method === 'POST') { res.writeHead(204); res.end(); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, users,
    addUser({ id, email, name = 'Test User', emailVerified = true }) {
      const token = `test-token-${id}`;
      users.set(token, {
        id, email,
        email_confirmed_at: emailVerified ? new Date().toISOString() : null,
        user_metadata: { name },
        created_at: new Date().toISOString(),
      });
      return token;
    },
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}

export function testConfig(overrides = {}) {
  return {
    baseURL: BASE, production: false, databaseURL: DATABASE_URL,
    supabase: { url: 'http://127.0.0.1:9', anonKey: 'test-anon-key', serviceRoleKey: 'test-service-key' },
    anthropic: { apiKey: 'test-anthropic-key', baseURL: 'http://127.0.0.1:9' },
    openai: { apiKey: 'test-openai-key', baseURL: 'http://127.0.0.1:9' },
    adminEmails: ['owner@impulse.test'],
    trustedOrigins: [], websiteURL: 'https://impulse-ide.vercel.app',
    ...overrides,
  };
}

export async function setup({ fake, fakeOpenAI } = {}) {
  const fakeSupabase = await startFakeSupabase();
  const pool = createPool(DATABASE_URL, { max: 4 });
  await pool.query('drop schema if exists public cascade');
  await pool.query('create schema public');
  const config = testConfig({
    supabase: { url: fakeSupabase.url, anonKey: 'test-anon-key', serviceRoleKey: 'test-service-key' },
    ...(fake ? { anthropic: { apiKey: 'test-anthropic-key', baseURL: fake.url } } : {}),
    ...(fakeOpenAI ? { openai: { apiKey: 'test-openai-key', baseURL: fakeOpenAI.url } } : {}),
  });
  await migrate({ pool });
  const logs = [];
  const background = [];
  const { app, settings } = createApp({
    config, pool, log: (m) => logs.push(m), background: (p) => background.push(p.catch(() => {})),
  });
  const randomIP = () => `10.${(Math.random() * 255) | 0}.${(Math.random() * 255) | 0}.${(Math.random() * 254 + 1) | 0}`;
  const request = (path, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', randomIP());
    return app.fetch(new Request(`${BASE}${path}`, { ...init, headers }));
  };
  const t = {
    pool, config, app, settings, logs, request, fakeSupabase,
    settleBackground: () => Promise.all(background.splice(0)),
    async close() {
      await t.settleBackground();
      await pool.end();
      await fakeSupabase.close();
    },
    json: (path, body, init = {}) => request(path, {
      method: 'POST', ...init,
      headers: { 'content-type': 'application/json', ...(init.headers || {}) },
      body: JSON.stringify(body),
    }),
    async signUp(email, { name = 'Test User' } = {}) {
      const id = crypto.randomUUID();
      const token = fakeSupabase.addUser({ id, email, name });
      await request('/v1/me', { headers: { authorization: `Bearer ${token}` } });
      return { token, user: { id, email, name } };
    },
    bearer: (token) => ({ authorization: `Bearer ${token}` }),
  };
  return t;
}

export async function readAll(res) {
  return new TextDecoder().decode(await res.arrayBuffer());
}
```

#### Delete test files:
- `cloud/test/auth.test.js`
- `cloud/test/desktop.test.js`

#### Fix `cloud/test/admin.test.js`:

Line 78 tests signing in with password after ban. Replace with checking the token returns 403:
```js
// Old:
const signIn = await t.json('/api/auth/sign-in/email', { email: 'member@impulse.test', password: 'correct horse battery' });
// New:
const blocked = await t.request('/v1/me', { headers: t.bearer(member.token) });
assert.equal(blocked.status, 403);
```

#### New file: `cloud/test/rls.test.js`

```js
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

describe('RLS', () => {
  let t;
  after(async () => t?.close());

  test('all public tables have RLS enabled', async () => {
    t = await setup();
    const { rows } = await t.pool.query(
      `select c.relname, c.relrowsecurity
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    for (const row of rows) {
      assert.equal(row.relrowsecurity, true, `${row.relname} should have RLS enabled`);
    }
  });
});
```

#### New file: `cloud/test/auth-shim.test.js`

```js
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

describe('auth shim', () => {
  let t;
  after(async () => t?.close());

  test('invalid token returns 401', async () => {
    t = await setup();
    const res = await t.request('/v1/me', { headers: { authorization: 'Bearer garbage' } });
    assert.equal(res.status, 401);
  });

  test('banned user returns 403', async () => {
    const { token, user } = await t.signUp('ban-test@impulse.test');
    await t.pool.query(`update "user" set banned = true where id = $1`, [user.id]);
    const res = await t.request('/v1/me', { headers: t.bearer(token) });
    assert.equal(res.status, 403);
  });

  test('admin email gets admin role', async () => {
    const { token } = await t.signUp('owner@impulse.test', { name: 'Owner' });
    const res = await t.request('/v1/me', { headers: t.bearer(token) });
    const data = await res.json();
    assert.equal(data.isAdmin, true);
  });
});
```

### Commit 1 message

```
Cloud: replace Better Auth with Supabase auth shim

Drop Better Auth tables, recreate "user" with FK-compatible columns,
enable RLS on all public tables. Auth shim verifies tokens against
Supabase /auth/v1/user. Account and admin APIs adapted. Test harness
uses fake Supabase server.

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

Run: `cd cloud && npm test`

---

## Commit 2: Sign-in and admin pages

### Task 11 — Sign-in page

No CSP headers in app.js. Supabase JS from CDN is safe.

#### `cloud/public/sign-in/index.html`

1. Add before the sign-in.js script:
   ```html
   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"></script>
   ```
2. Change `<script type="module" src="/sign-in/sign-in.js">` to `<script src="/sign-in/sign-in.js" defer>` (UMD supabase-js needs global `window.supabase`).

#### `cloud/public/sign-in/sign-in.js` (full rewrite)

```js
const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);

const desktop = params.get('desktop') === '1'
  && /^\d{4,5}$/.test(params.get('port') || '')
  && /^[A-Za-z0-9_-]{16,128}$/.test(params.get('state') || '');
const next = /^\/(?!\/)[\w\-./?=&%]*$/.test(params.get('next') || '') ? params.get('next') : null;

let supa = null;
let pendingEmail = '';

function show(step) {
  for (const el of document.querySelectorAll('.step')) el.hidden = el.dataset.step !== step;
  setError('');
  const first = document.querySelector(`.step[data-step="${step}"] input`);
  if (first && !first.value) requestAnimationFrame(() => first.focus());
}

function setError(message) {
  const el = $('#error');
  el.textContent = message || '';
  el.hidden = !message;
}

function busy(text) {
  $('#busyText').textContent = text;
  show('busy');
}

function friendly(error) {
  if (!error) return 'Something went wrong. Try again.';
  const msg = error.message || String(error);
  if (msg.includes('rate') || msg.includes('429')) return 'Too many tries. Wait a minute and try again.';
  if (msg.includes('Invalid') || msg.includes('expired')) return 'That code isn\'t right or has expired.';
  return msg;
}

function finishDesktop(session) {
  if (!desktop || !session) return false;
  const port = params.get('port');
  const state = params.get('state');
  const target = `http://127.0.0.1:${port}/callback?${new URLSearchParams({
    access_token: session.access_token,
    refresh_token: session.refresh_token || '',
    expires_at: String(session.expires_at || ''),
    state,
  })}`;
  busy('Opening Impulse…');
  location.replace(target);
  return true;
}

function finish(user) {
  if (next) { location.replace(next); return; }
  $('#whoEmail').textContent = user?.email || '';
  $('#adminLink').hidden = user?.role !== 'admin';
  show('signed-in');
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function startProvider(provider) {
  busy(`Opening ${provider === 'github' ? 'GitHub' : 'Google'}…`);
  if (!supa) { show('choose'); setError('Sign-in isn\'t set up.'); return; }
  const redirectTo = desktop
    ? `${location.origin}/sign-in/?${new URLSearchParams({ desktop: '1', port: params.get('port'), state: params.get('state'), provider_done: '1' })}`
    : (next ? `${location.origin}${next}` : `${location.origin}/sign-in/`);
  const { error } = await supa.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error) { show('choose'); setError(friendly(error)); }
}

async function sendOtp(email) {
  if (!supa) return { error: new Error('Sign-in isn\'t set up.') };
  return supa.auth.signInWithOtp({ email });
}

function toVerify(email) {
  pendingEmail = email;
  $('#verifyEmail').textContent = email;
  $('#verifyForm').reset();
  show('verify');
}

function wire() {
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); show(go.dataset.go); }
    const provider = e.target.closest('[data-provider]');
    if (provider) startProvider(provider.dataset.provider);
  });

  $('#emailForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = formValues(e.target).email?.trim();
    if (!email) return setError('Enter your email.');
    const button = e.target.querySelector('button');
    button.disabled = true;
    const { error } = await sendOtp(email);
    button.disabled = false;
    if (error) return setError(friendly(error));
    toVerify(email);
  });

  $('#verifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const otp = formValues(e.target).otp?.trim();
    if (!/^\d{6}$/.test(otp || '')) return setError('Enter the 6-digit code from the email.');
    const { data, error } = await supa.auth.verifyOtp({ email: pendingEmail, token: otp, type: 'email' });
    if (error) return setError(friendly(error));
    if (data.session && finishDesktop(data.session)) return;
    const { data: { user } } = await supa.auth.getUser();
    finish(user);
  });
  $('#verifyForm input').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    if (e.target.value.length === 6) e.target.form.requestSubmit();
  });

  let resendTimer = null;
  $('#resend').addEventListener('click', async (e) => {
    e.preventDefault();
    if (resendTimer) return;
    const link = e.currentTarget;
    const { error } = await sendOtp(pendingEmail);
    if (error) return setError(friendly(error));
    setError('');
    let left = 30;
    link.setAttribute('aria-disabled', 'true');
    link.textContent = `New code sent \xb7 ${left}s`;
    resendTimer = setInterval(() => {
      left -= 1;
      link.textContent = left > 0 ? `New code sent \xb7 ${left}s` : 'Send a new code';
      if (left <= 0) { clearInterval(resendTimer); resendTimer = null; link.removeAttribute('aria-disabled'); }
    }, 1000);
  });

  $('#signOut').addEventListener('click', async () => {
    if (supa) await supa.auth.signOut({ scope: 'local' });
    show('choose');
  });
}

async function init() {
  wire();
  let config = {};
  try { config = await (await fetch('/v1/config')).json(); } catch {}
  if (config.supabase?.url && config.supabase?.anonKey) {
    const opts = desktop ? { auth: { persistSession: false, autoRefreshToken: false } } : {};
    supa = window.supabase.createClient(config.supabase.url, config.supabase.anonKey, opts);
  }
  const hasProviders = !!supa;
  document.querySelector('[data-provider="google"]').hidden = !hasProviders;
  document.querySelector('[data-provider="github"]').hidden = !hasProviders;
  $('#orRule').hidden = !hasProviders;
  $('#emailForm').hidden = !hasProviders;
  $('#testBtn').hidden = true;
  if (config.welcomeCredits) {
    const h = Number(config.freePeriodHours);
    const every = h > 0 ? (h === 1 ? 'every hour' : h % 24 === 0 ? (h === 24 ? 'every day' : `every ${h / 24} days`) : `every ${h} hours`) : 'every month';
    $('#chooseSub').textContent = `${config.welcomeCredits} free credits to start, then ${config.freeMonthlyCredits} ${every}. No card needed.`;
  }
  $('#getApp').href = config.website || '/';
  $('#desktopNote').hidden = !desktop;

  if (params.get('error')) {
    show('choose');
    setError('That sign-in didn\'t finish. Enter your email to try again.');
    return;
  }

  if (params.get('provider_done') === '1' && supabase) {
    busy('Finishing sign-in…');
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      if (finishDesktop(session)) return;
      const { data: { user } } = await supabase.auth.getUser();
      finish(user);
      return;
    }
    show('choose');
    setError('That sign-in didn\'t finish. Try again.');
    return;
  }

  if (!hasProviders) {
    show('choose');
    setError('Sign-in isn\'t set up on this server yet.');
    return;
  }

  const provider = params.get('provider');
  if (desktop && (provider === 'google' || provider === 'github')) {
    startProvider(provider);
    return;
  }

  if (!desktop && supabase) {
    const { data: { session } } = await supabase.auth.getSession();
    if (session) {
      const { data: { user } } = await supabase.auth.getUser();
      finish(user);
      return;
    }
  }
  show('choose');
}

init();
```

### Task 12 — Admin console

#### `cloud/public/admin/index.html`

Add before admin.js:
```html
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"></script>
```

#### `cloud/public/admin/admin.js` targeted edits

1. After `class ApiError extends Error {}` (line 46), before `call()`, add:
   ```js
   let adminSupabase = null;

   async function freshToken() {
     if (!adminSupabase) return null;
     const { data: { session } } = await adminSupabase.auth.getSession();
     return session?.access_token || null;
   }
   ```

2. Replace `call()` (line 48-65):
   ```js
   async function call(method, path, body) {
     const token = await freshToken();
     const res = await fetch(`/admin/api${path}`, {
       method,
       headers: {
         ...(method === 'GET' ? {} : { 'content-type': 'application/json', 'x-impulse-admin': '1' }),
         ...(token ? { authorization: `Bearer ${token}` } : {}),
       },
       body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
     });
     let data = null;
     try { data = await res.json(); } catch {}
     if (res.status === 401) { location.href = '/sign-in/?next=/admin/'; throw new ApiError('Signed out'); }
     if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`);
     return data;
   }
   ```

3. Replace `signOut()` (line 576-579):
   ```js
   async function signOut() {
     if (adminSupabase) await adminSupabase.auth.signOut();
     location.href = '/sign-in/?next=/admin/';
   }
   ```

4. Replace `start()` opening (line 581-583):
   ```js
   async function start() {
     gate('Checking your session…', 'amber pulse');
     let config = {};
     try { config = await (await fetch('/v1/config')).json(); } catch {}
     if (config.supabase?.url && config.supabase?.anonKey) {
       adminSupabase = window.supabase.createClient(config.supabase.url, config.supabase.anonKey);
     }
     const token = await freshToken();
     const res = await fetch('/admin/api/me', {
       headers: token ? { authorization: `Bearer ${token}` } : {},
     });
   ```

### Commit 2 message

```
Cloud: sign-in and admin pages use Supabase JS client

Sign-in: passwordless email OTP, Google/GitHub via signInWithOAuth.
Desktop flow hands tokens to loopback. Admin console: bearer tokens
from Supabase session.

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

---

## Commit 3: IDE auth client

### Task 13a — `loopback.js`

1. Delete `pkcePair` function and its export.
2. Keep `server.listen(0, ...)` — the port is dynamic; Supabase never redirects to the loopback (the sign-in page does that in JS).
2b. Add `.unref()` to the timeout timer so Node can exit: `timer = setTimeout(...); timer.unref?.();`
3. Replace the code validation block (line 41-51):

   Old:
   ```js
   const got = url.searchParams.get('code') || '';
   if (url.searchParams.get('state') !== state || !/^[A-Za-z0-9_-]{43}$/.test(got)) {
     res.writeHead(400, { 'content-type': 'text/plain' });
     res.end('This sign-in link does not belong to the Impulse window that is waiting.');
     return;
   }
   clearTimeout(timer);
   settle({
     code: got,
     finish: (target) => {
   ```

   New:
   ```js
   if (url.searchParams.get('state') !== state) {
     res.writeHead(400, { 'content-type': 'text/plain' });
     res.end('This sign-in link does not belong to the Impulse window that is waiting.');
     return;
   }
   clearTimeout(timer);
   settle({
     params: url.searchParams,
     finish: (target) => {
   ```

   Also update the JSDoc return type:
   ```
   @returns {Promise<{ port: number, code: Promise<{ params: URLSearchParams, finish: (url: string) => void }>, close: () => void, cancel: () => void }>}
   ```

4. Update module.exports:
   ```js
   module.exports = { listenForCode };
   ```

### Task 13b — `account.js` targeted edits

No Supabase JS client in the main process — just raw fetch against GoTrue REST endpoints. The server config (from `/v1/config`) provides `supabase.url` and `supabase.anonKey`.

#### 13b.1 — Imports

Old:
```js
const { pkcePair, listenForCode } = require('./loopback');
```

New:
```js
const crypto = require('crypto');
const { listenForCode } = require('./loopback');
```

#### 13b.2 — `friendly()` (full replace)

Old:
```js
function friendly(code, status, message) {
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  switch (code) {
    case 'INVALID_EMAIL_OR_PASSWORD': return 'That email and password don\'t match.';
    case 'EMAIL_NOT_VERIFIED': return 'Verify your email first. We sent you a code.';
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL': return 'An account with this email already exists. Sign in instead.';
    case 'PASSWORD_TOO_SHORT': return 'Use at least 8 characters for the password.';
    case 'PASSWORD_TOO_LONG': return 'That password is too long.';
    case 'INVALID_EMAIL': return 'That doesn\'t look like an email address.';
    case 'INVALID_OTP': return 'That code isn\'t right.';
    case 'OTP_EXPIRED': return 'That code expired. Send a new one.';
    case 'TOO_MANY_ATTEMPTS': return 'Too many wrong codes. Send a new one.';
    case 'BANNED_USER': return 'This account is suspended.';
    default: return message || 'Something went wrong. Try again.';
  }
}
```

New:
```js
function friendly(data, status) {
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  const msg = data?.error_description || data?.msg || data?.message || data?.error?.message || '';
  if (msg.includes('Invalid') || msg.includes('invalid') || msg.includes('expired')) return 'That code isn\'t right or has expired.';
  if (msg.includes('banned') || msg.includes('suspended')) return 'This account is suspended.';
  return msg || 'Something went wrong. Try again.';
}
```

#### 13b.3 — Constructor fields

Old:
```js
    this.token = null;
    this.me = null;
```

New:
```js
    this.session = null;
    this.me = null;
    this._refreshTimer = null;
```

#### 13b.3b — Backward-compat getter (insert after constructor closing brace)

`shareFix`, `knownFixes`, `learningManifest` read `this.token` as a signed-in guard.
Add a getter so they keep working without per-line edits:
```js
  get token() { return this.session?.access_token || null; }
```

#### 13b.4 — `load()`

Old:
```js
  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved?.token) {
        this.token = saved.encrypted
          ? this.safeStorage.decryptString(Buffer.from(saved.token, 'base64'))
          : saved.token;
      }
      // Shown until the first refresh, so the app opens signed in while offline.
      this.me = saved?.me || null;
    } catch {
      this.token = null;
      this.me = null;
    }
  }
```

New:
```js
  load() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved?.v === 2 && saved.session) {
        const raw = saved.encrypted
          ? this.safeStorage.decryptString(Buffer.from(saved.session, 'base64'))
          : saved.session;
        this.session = JSON.parse(raw);
      }
      this.me = saved?.me || null;
      if (this.session) this._scheduleRefresh();
    } catch {
      this.session = null;
      this.me = null;
    }
  }
```

#### 13b.5 — `persist()`

Old:
```js
  persist() {
    const encrypt = !!this.token && !!this.safeStorage?.isEncryptionAvailable?.();
    const data = {
      v: 1,
      encrypted: encrypt,
      token: this.token ? (encrypt ? this.safeStorage.encryptString(this.token).toString('base64') : this.token) : null,
      me: this.token ? this.me : null,
    };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(data), { mode: 0o600 });
  }
```

New:
```js
  persist() {
    const raw = this.session ? JSON.stringify(this.session) : null;
    const encrypt = !!raw && !!this.safeStorage?.isEncryptionAvailable?.();
    const data = {
      v: 2,
      encrypted: encrypt,
      session: raw ? (encrypt ? this.safeStorage.encryptString(raw).toString('base64') : raw) : null,
      me: this.session ? this.me : null,
    };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(data), { mode: 0o600 });
  }
```

#### 13b.6 — `setToken()` → `setSession()`, and `sessionToken()`

Old:
```js
  setToken(token) {
    this.token = token || null;
    if (!token) this.me = null;
    this.persist();
  }

  /** The session token, for the AI provider. */
  sessionToken() {
    return this.token;
  }
```

New:
```js
  setSession(session) {
    this.session = session || null;
    if (!session) { this.me = null; clearTimeout(this._refreshTimer); }
    this.persist();
  }

  sessionToken() {
    return this.session?.access_token || null;
  }
```

#### 13b.7 — `request()` with 401 retry

Old:
```js
  async request(method, pathname, { body, auth = true } = {}) {
    if (!this.baseURL) return { ok: false, status: 0, data: null, error: 'Impulse Cloud isn\'t set up in this build.' };
    const headers = {
      accept: 'application/json',
      // Node's fetch sends Sec-Fetch-Mode, so Better Auth's CSRF check wants an
      // Origin. The app is a first-party client (bearer tokens, no cookies).
      origin: new URL(this.baseURL).origin,
      'user-agent': `Impulse IDE/${this.version} (${process.platform})`,
      'x-impulse-client': `Impulse IDE/${this.version}`,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth && this.token) headers.authorization = `Bearer ${this.token}`;
    let res;
    try {
      res = await this.fetch(`${this.baseURL}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { ok: false, status: 0, data: null, offline: true, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
    let data = null;
    try {
      data = await res.json();
    } catch { /* empty body */ }
    const error = res.ok ? null : friendly(data?.code, res.status, data?.message || data?.error?.message);
    return { ok: res.ok, status: res.status, data, headers: res.headers, error };
  }
```

New:
```js
  async request(method, pathname, { body, auth = true } = {}) {
    if (!this.baseURL) return { ok: false, status: 0, data: null, error: 'Impulse Cloud isn\'t set up in this build.' };
    const doFetch = async () => {
      const headers = {
        accept: 'application/json',
        'user-agent': `Impulse IDE/${this.version} (${process.platform})`,
        'x-impulse-client': `Impulse IDE/${this.version}`,
      };
      if (body !== undefined) headers['content-type'] = 'application/json';
      if (auth && this.session?.access_token) headers.authorization = `Bearer ${this.session.access_token}`;
      const res = await this.fetch(`${this.baseURL}${pathname}`, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      let data = null;
      try { data = await res.json(); } catch {}
      return { ok: res.ok, status: res.status, data, headers: res.headers, error: res.ok ? null : friendly(data, res.status) };
    };
    let result;
    try { result = await doFetch(); } catch {
      return { ok: false, status: 0, data: null, offline: true, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
    if (result.status === 401 && auth && this.session?.refresh_token) {
      await this._refreshToken();
      if (this.session?.access_token) {
        try { return await doFetch(); } catch {
          return { ok: false, status: 0, data: null, offline: true, error: 'Can\'t reach Impulse. Check your internet connection.' };
        }
      }
    }
    return result;
  }
```

#### 13b.8 — New methods (insert after `request()` closing brace, before `// ── learning`)

```js
  _scheduleRefresh() {
    clearTimeout(this._refreshTimer);
    if (!this.session?.expires_at) return;
    const ms = Math.max(10_000, (this.session.expires_at - 60) * 1000 - Date.now());
    this._refreshTimer = setTimeout(() => this._refreshToken(), ms);
    this._refreshTimer.unref?.();
  }

  async _refreshToken() {
    if (this._refreshing) return this._refreshing;
    this._refreshing = this._doRefresh();
    try { return await this._refreshing; } finally { this._refreshing = null; }
  }

  async _doRefresh() {
    const supabase = (await this.config())?.supabase || this.serverConfig?.supabase;
    if (!this.session?.refresh_token || !supabase?.url) return;
    try {
      const res = await this.fetch(`${supabase.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: supabase.anonKey },
        body: JSON.stringify({ refresh_token: this.session.refresh_token }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) { this.setSession(null); this.offline = false; this.changed(); }
        return;
      }
      const data = await res.json();
      this.session = {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
      };
      this.persist();
      this._scheduleRefresh();
      this.changed();
    } catch { /* network error — next load retries */ }
  }
```

#### 13b.9 — `status()` field change

Old:
```js
      signedIn: !!this.token && !!me,
```
New:
```js
      signedIn: !!this.session?.access_token && !!me,
```

Old:
```js
      auth: this.serverConfig?.auth || null,
```
New:
```js
      supabase: this.serverConfig?.supabase || null,
```

#### 13b.10 — `refresh()`

Old:
```js
    if (!this.token) return this.status();
```
New:
```js
    if (!this.session?.access_token) return this.status();
```

Old (inside refresh):
```js
        this.setToken(null);
```
New:
```js
        this.setSession(null);
```

#### 13b.11 — `adopt()`

Old:
```js
  async adopt(token) {
    this.setToken(token);
    await this.refresh();
```

New:
```js
  async adopt(session) {
    this.setSession(session);
    this._scheduleRefresh();
    await this.refresh();
```

#### 13b.12 — Email methods (replace entire section)

Old:
```js
  // ── email + password ─────────────────────────────────────────────────────

  async signInEmail(email, password) {
    ...
  }
  async signUpEmail(name, email, password) { ... }
  async verifyEmail(email, otp) { ... }
  async resendCode(email) { ... }
  async requestPasswordReset(email) { ... }
  async resetPassword(email, otp, password) { ... }
```

New (replace from `// ── email + password` through `resetPassword` closing brace):
```js
  // ── email (passwordless OTP via Supabase) ───────────────────────────────

  async signInEmail(email) {
    const supabase = (await this.config())?.supabase || this.serverConfig?.supabase;
    if (!supabase?.url) return { ok: false, error: 'Impulse Cloud isn\'t set up in this build.' };
    try {
      const res = await this.fetch(`${supabase.url}/auth/v1/otp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: supabase.anonKey },
        body: JSON.stringify({ email }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { ok: false, error: friendly(data, res.status) };
      }
      return { ok: true, needsVerification: true, email };
    } catch {
      return { ok: false, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
  }

  async verifyEmail(email, otp) {
    const supabase = (await this.config())?.supabase || this.serverConfig?.supabase;
    if (!supabase?.url) return { ok: false, error: 'Impulse Cloud isn\'t set up in this build.' };
    try {
      const res = await this.fetch(`${supabase.url}/auth/v1/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: supabase.anonKey },
        body: JSON.stringify({ email, token: otp, type: 'email' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { ok: false, error: friendly(data, res.status) };
      }
      const data = await res.json();
      return this.adopt({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
      });
    } catch {
      return { ok: false, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
  }

  async resendCode(email) {
    return this.signInEmail(email);
  }
```

#### 13b.13 — `signInWithProvider()` (full replace)

Old:
```js
  async signInWithProvider(provider) {
    ...
    const { verifier, challenge, state } = pkcePair();
    ...
    await this.openExternal(`${this.baseURL}/sign-in/?${new URLSearchParams({ desktop: '1', provider, port: String(listener.port), state, challenge })}`);
    const { code, finish } = await listener.code;
    const res = await this.request('POST', '/desktop/token', { body: { code, verifier }, auth: false });
    if (!res.ok || !res.data?.token) {
      finish(done('error'));
      ...
    }
    const result = await this.adopt(res.data.token);
    ...
```

New:
```js
  async signInWithProvider(provider) {
    if (!['google', 'github'].includes(provider)) return { ok: false, error: 'Unknown sign-in method.' };
    if (!this.baseURL) return { ok: false, error: 'Impulse Cloud isn\'t set up in this build.' };
    this.cancelSignIn();
    const state = crypto.randomBytes(16).toString('base64url');
    let listener;
    try {
      listener = await listenForCode({ state });
    } catch {
      return { ok: false, error: 'Impulse couldn\'t open a local port for the sign-in. Try again.' };
    }
    const pending = { provider, listener };
    this.pendingSignIn = pending;
    this.changed();
    const done = (status) => `${this.baseURL}/desktop/done/?status=${status}`;
    try {
      await this.openExternal(`${this.baseURL}/sign-in/?${new URLSearchParams({ desktop: '1', provider, port: String(listener.port), state })}`);
      const { params, finish } = await listener.code;
      const accessToken = params.get('access_token');
      if (!accessToken) {
        finish(done('error'));
        return { ok: false, error: 'The sign-in didn\'t finish. Try again.' };
      }
      const session = {
        access_token: accessToken,
        refresh_token: params.get('refresh_token') || '',
        expires_at: Number(params.get('expires_at')) || Math.floor(Date.now() / 1000) + 3600,
      };
      const result = await this.adopt(session);
      finish(done(result.ok ? 'ok' : 'error'));
      return result;
    } catch (error) {
      if (error?.code === 'cancelled') return { ok: false, cancelled: true };
      return { ok: false, error: error?.message || 'The sign-in didn\'t finish.' };
    } finally {
      if (this.pendingSignIn === pending) this.pendingSignIn = null;
      listener.close();
      this.changed();
    }
  }
```

#### 13b.14 — `signOut()`

Old:
```js
  async signOut() {
    this.cancelSignIn();
    if (this.token) await this.request('POST', '/api/auth/sign-out', { body: {} }).catch(() => {});
    this.setToken(null);
    this.offline = false;
    this.changed();
    return { ok: true, status: this.status() };
  }
```

New:
```js
  async signOut() {
    this.cancelSignIn();
    const supabase = (await this.config())?.supabase || this.serverConfig?.supabase;
    if (this.session?.access_token && supabase?.url) {
      await this.fetch(`${supabase.url}/auth/v1/logout`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.session.access_token}`, apikey: supabase.anonKey },
      }).catch(() => {});
    }
    this.setSession(null);
    this.offline = false;
    this.changed();
    return { ok: true, status: this.status() };
  }
```

### Task 13c — `cloudHandlers.js`

#### Schemas

Old:
```js
const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(1).max(128);
const otp = z.string().trim().regex(/^\d{6}$/);

const inputs = {
  signIn: z.object({ email, password }),
  signUp: z.object({ name: z.string().trim().min(1).max(80), email, password: z.string().min(8).max(128) }),
  verify: z.object({ email, otp }),
  emailOnly: z.object({ email }),
  reset: z.object({ email, otp, password: z.string().min(8).max(128) }),
```

New:
```js
const email = z.string().trim().toLowerCase().email().max(254);
const otp = z.string().trim().regex(/^\d{6}$/);

const inputs = {
  signIn: z.object({ email }),
  verify: z.object({ email, otp }),
  emailOnly: z.object({ email }),
```

#### Handlers

Old:
```js
  ipcMain.handle('cloud:sign-in-email', handle('cloud:sign-in-email', inputs.signIn, ({ email: e, password: p }) => account.signInEmail(e, p)));
  ipcMain.handle('cloud:sign-up-email', handle('cloud:sign-up-email', inputs.signUp, ({ name, email: e, password: p }) => account.signUpEmail(name, e, p)));
  ipcMain.handle('cloud:verify-email', handle('cloud:verify-email', inputs.verify, ({ email: e, otp: code }) => account.verifyEmail(e, code)));
  ipcMain.handle('cloud:resend-code', handle('cloud:resend-code', inputs.emailOnly, ({ email: e }) => account.resendCode(e)));
  ipcMain.handle('cloud:request-password-reset', handle('cloud:request-password-reset', inputs.emailOnly, ({ email: e }) => account.requestPasswordReset(e)));
  ipcMain.handle('cloud:reset-password', handle('cloud:reset-password', inputs.reset, ({ email: e, otp: code, password: p }) => account.resetPassword(e, code, p)));
```

New:
```js
  ipcMain.handle('cloud:sign-in-email', handle('cloud:sign-in-email', inputs.signIn, ({ email: e }) => account.signInEmail(e)));
  ipcMain.handle('cloud:verify-email', handle('cloud:verify-email', inputs.verify, ({ email: e, otp: code }) => account.verifyEmail(e, code)));
  ipcMain.handle('cloud:resend-code', handle('cloud:resend-code', inputs.emailOnly, ({ email: e }) => account.resendCode(e)));
```

### Task 13d — `preload.js`

Old:
```js
    signInEmail: (email, password) => ipcRenderer.invoke('cloud:sign-in-email', { email, password }),
    signUpEmail: (name, email, password) => ipcRenderer.invoke('cloud:sign-up-email', { name, email, password }),
    verifyEmail: (email, otp) => ipcRenderer.invoke('cloud:verify-email', { email, otp }),
    resendCode: (email) => ipcRenderer.invoke('cloud:resend-code', { email }),
    requestPasswordReset: (email) => ipcRenderer.invoke('cloud:request-password-reset', { email }),
    resetPassword: (email, otp, password) => ipcRenderer.invoke('cloud:reset-password', { email, otp, password }),
```

New:
```js
    signInEmail: (email) => ipcRenderer.invoke('cloud:sign-in-email', { email }),
    verifyEmail: (email, otp) => ipcRenderer.invoke('cloud:verify-email', { email, otp }),
    resendCode: (email) => ipcRenderer.invoke('cloud:resend-code', { email }),
```

### Task 13e — `vibe/account.js`

#### Auth check

Old:
```js
      const auth = status.auth || { google: true, github: true, email: true };
```

New:
```js
      const auth = status.supabase ? { google: true, github: true, email: true } : {};
```

#### Choose step: remove password field, email-only submit

Old:
```js
        const mail = field('Email', { type: 'email', autocomplete: 'email', required: true, value: email });
        const pass = field('Password', { type: 'password', autocomplete: 'current-password', required: true });
        const submit = h('button', { type: 'submit', class: 'v-btn primary block', text: 'Sign in', dataset: { label: 'Sign in' } });
        const form = h('form', { class: 'v-form', novalidate: true }, mail.row, pass.row, submit);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          email = mail.input.value.trim();
          if (!email || !pass.input.value) return err.show('Enter your email and password.');
          busy(submit, true, 'Signing in…');
          const result = await api.cloud.signInEmail(email, pass.input.value);
          busy(submit, false, 'Signing in…');
          if (await finished(result)) return;
          if (result?.needsVerification) return show('verify');
          err.show(result?.error || 'Could not sign in.');
        });
```

New:
```js
        const mail = field('Email', { type: 'email', autocomplete: 'email', required: true, value: email });
        const submit = h('button', { type: 'submit', class: 'v-btn primary block', text: 'Continue with email', dataset: { label: 'Continue with email' } });
        const form = h('form', { class: 'v-form', novalidate: true }, mail.row, submit);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          email = mail.input.value.trim();
          if (!email) return err.show('Enter your email.');
          busy(submit, true, 'Sending code…');
          const result = await api.cloud.signInEmail(email);
          busy(submit, false, 'Sending code…');
          if (await finished(result)) return;
          if (result?.needsVerification) return show('verify');
          err.show(result?.error || 'Could not send the code.');
        });
```

#### Remove signup/forgot links from choose step

Old:
```js
          auth.email ? h('div', { class: 'v-links' },
            h('button', { type: 'button', class: 'v-link', text: 'Create an account', onclick: () => show('signup') }),
            h('button', { type: 'button', class: 'v-link', text: 'Forgot password?', onclick: () => show('forgot') })) : null);
```

New (just close the `add()` call without the links):
```js
          );
```

Note: the preceding `,` after `err.el` must become the last arg. Read the surrounding `add(d.body,` call to verify placement.

#### Delete entire `if (step === 'signup') { ... }` block (lines 179-203)

#### Delete entire `if (step === 'forgot') { ... }` block (lines 252-270)

#### Delete entire `if (step === 'reset') { ... }` block (lines 272-289)

### Task 13f — No IDE dependency needed

The main process uses raw fetch against Supabase REST endpoints (`/auth/v1/otp`, `/auth/v1/verify`, `/auth/v1/token`, `/auth/v1/logout`). No `@supabase/supabase-js` in the IDE — only the cloud sign-in page and admin page use it (via CDN, already in Tasks 11–12).

### Task 13g — `account.test.js` (full rewrite)

```js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { CloudAccount } = require('../account');

const BASE = 'https://cloud.impulse.test';
const SUPA = { url: 'http://supa.test', anonKey: 'test-anon' };

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...s].reverse().join('')),
  decryptString: (b) => [...b.toString()].reverse().join(''),
};

const ME = { user: { id: 'u1', name: 'Ada', email: 'ada@impulse.test', emailVerified: true, role: 'user' }, needsVerification: false, isAdmin: false, credits: { plan: 'free', remaining: 300 } };
const SESSION = { access_token: 'at-123', refresh_token: 'rt-456', expires_at: Math.floor(Date.now() / 1000) + 3600 };

function response(status, body, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body };
}

function fakeFetch(routes, calls = []) {
  return async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init?.method || 'GET', url, path: u.pathname + u.search, headers: init?.headers, body: init?.body ? JSON.parse(init.body) : undefined });
    const route = routes[`${init?.method || 'GET'} ${u.origin}${u.pathname}`] || routes[`${init?.method || 'GET'} ${u.pathname}`];
    if (!route) return response(404, { error: 'not_found' });
    return typeof route === 'function' ? route(init) : route;
  };
}

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'impulse-account-'));
  return path.join(dir, 'impulse-account.json');
}

function makeAccount(opts = {}) {
  const a = new CloudAccount({ baseURL: BASE, file: tempFile(), safeStorage, version: '2.1.0', ...opts });
  a.serverConfig = { supabase: SUPA, ...(opts.serverConfig || {}) };
  return a;
}

describe('CloudAccount (Supabase)', () => {
  test('email OTP: signInEmail sends OTP, verifyEmail adopts session', async () => {
    const calls = [];
    const account = makeAccount({
      fetch: fakeFetch({
        [`POST ${SUPA.url}/auth/v1/otp`]: response(200, {}),
        [`POST ${SUPA.url}/auth/v1/verify`]: response(200, { access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600 }),
        'GET /v1/me': response(200, ME),
      }, calls),
    });
    const send = await account.signInEmail('ada@impulse.test');
    expect(send).toMatchObject({ ok: true, needsVerification: true, email: 'ada@impulse.test' });
    const otpCall = calls.find((c) => c.path.includes('/otp'));
    expect(otpCall.body.email).toBe('ada@impulse.test');

    const verify = await account.verifyEmail('ada@impulse.test', '123456');
    expect(verify.ok).toBe(true);
    expect(account.sessionToken()).toBe('at-new');
    expect(account.status()).toMatchObject({ signedIn: true, user: { email: 'ada@impulse.test' } });
  });

  test('v2 session persists encrypted and reloads', async () => {
    const file = tempFile();
    const account = makeAccount({
      file,
      fetch: fakeFetch({
        [`POST ${SUPA.url}/auth/v1/verify`]: response(200, { access_token: 'at-persist', refresh_token: 'rt-persist', expires_in: 3600 }),
        'GET /v1/me': response(200, ME),
      }),
    });
    await account.verifyEmail('ada@impulse.test', '123456');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved.v).toBe(2);
    expect(saved.encrypted).toBe(true);
    expect(saved.session).not.toContain('at-persist');

    const again = new CloudAccount({ baseURL: BASE, file, safeStorage, fetch: fakeFetch({}) });
    again.serverConfig = { supabase: SUPA };
    expect(again.sessionToken()).toBe('at-persist');
    expect(again.status().signedIn).toBe(true);
  });

  test('server 401 signs out locally; offline keeps the cached account', async () => {
    const account = makeAccount({
      fetch: fakeFetch({
        [`POST ${SUPA.url}/auth/v1/verify`]: response(200, { access_token: 'at-x', refresh_token: 'rt-x', expires_in: 3600 }),
        'GET /v1/me': response(200, ME),
      }),
    });
    await account.verifyEmail('ada@impulse.test', '123456');

    account.fetch = async () => { throw new TypeError('fetch failed'); };
    await account.refresh();
    expect(account.status()).toMatchObject({ signedIn: true, offline: true });

    account.fetch = fakeFetch({ 'GET /v1/me': response(401, {}) });
    await account.refresh();
    expect(account.status().signedIn).toBe(false);
    expect(account.sessionToken()).toBeNull();
  });

  test('provider sign-in receives tokens from loopback', async () => {
    let browserLanding = null;
    const account = makeAccount({
      fetch: fakeFetch({ 'GET /v1/me': response(200, ME) }),
      openExternal: async (url) => {
        const target = new URL(url);
        expect(target.pathname).toBe('/sign-in/');
        expect(target.searchParams.get('provider')).toBe('google');
        const port = target.searchParams.get('port');
        const state = target.searchParams.get('state');
        http.get(`http://127.0.0.1:${port}/callback?${new URLSearchParams({
          access_token: 'at-provider',
          refresh_token: 'rt-provider',
          expires_at: String(Math.floor(Date.now() / 1000) + 3600),
          state,
        })}`, (res) => {
          browserLanding = res.headers.location;
          res.resume();
        });
      },
    });
    const result = await account.signInWithProvider('google');
    expect(result.ok).toBe(true);
    expect(account.sessionToken()).toBe('at-provider');
    await new Promise((r) => setTimeout(r, 50));
    expect(browserLanding).toBe(`${BASE}/desktop/done/?status=ok`);
  });

  test('cancel sign-in ends the wait', async () => {
    const account = makeAccount({
      fetch: fakeFetch({}),
      openExternal: async (url) => {
        const port = new URL(url).searchParams.get('port');
        http.get(`http://127.0.0.1:${port}/callback?state=wrong&access_token=x`, (res) => {
          res.resume();
          setTimeout(() => account.cancelSignIn(), 10);
        });
      },
    });
    const result = await account.signInWithProvider('github');
    expect(result).toEqual({ ok: false, cancelled: true });
  });

  test('without a cloud URL nothing is sent', async () => {
    const fetchSpy = jest.fn();
    const account = new CloudAccount({ baseURL: null, file: tempFile(), safeStorage, fetch: fetchSpy });
    expect(account.status().configured).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
```

### Task 13h — Callers of `sessionToken()`

`main.js:487` (`aiAgent.credential = () => cloudAccount.sessionToken()`), `aiHandlers.js:27,37,105`: these are sync "do we have a token?" guards. They stay as-is — `sessionToken()` now returns `this.session?.access_token || null`, which is still sync.

The access token stays fresh because `_scheduleRefresh()` proactively refreshes ~60 s before expiry. If refresh fails (network down), the token expires and AI calls get 401 from the gateway, which the user sees as a sign-in prompt — acceptable degradation.

No code changes needed in these files.

### Commit 3 message

```
IDE: Supabase auth replaces Better Auth

CloudAccount uses @supabase/supabase-js for OTP and OAuth. Stores
access_token + refresh_token with proactive refresh timer. Sign-in
dialog simplified to email + OTP (no passwords). Loopback accepts
token params on fixed port.

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

Run: `npx jest src/main/services/cloud/__tests__/account.test.js`

---

## Commit 4: Config and docs

### `cloud/.env.example` (replace contents)

```
DATABASE_URL=postgres://postgres.xxx:password@aws-0-region.pooler.supabase.com:6543/postgres
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE_KEY=eyJ...
IMPULSE_CLOUD_URL=https://impulse-cloud.vercel.app
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
ADMIN_EMAILS=you@example.com
IMPULSE_WEBSITE_URL=https://impulse-ide.vercel.app
```

### Commit 4 message

```
Cloud: update .env.example for Supabase

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

---

## Not in this plan

- Stripe/payment, Supabase realtime, admin redesign
- Rate limiting, credit system, gateway, learning API changes (work as-is via the shim)
- Existing user migration (clean start)
- Vercel entry point (already correct)
