const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { CloudAccount } = require('../account');

const BASE = 'https://cloud.impulse.test';
const SUPA = { url: 'http://supa.test', anonKey: 'test-anon' };

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...s].reverse().join('')),
  decryptString: (b) => [...b.toString()].reverse().join(''),
};

const ME = { user: { id: 'u1', name: 'Ada', email: 'ada@impulse.test', emailVerified: true, role: 'user' }, needsVerification: false, isAdmin: false, credits: { plan: 'free', remaining: 300 } };
const NOW = () => Math.floor(Date.now() / 1000);
const SESSION = { access_token: 'at-123', refresh_token: 'rt-456', expires_at: NOW() + 3600 };
const TOKEN = `POST ${SUPA.url}/auth/v1/token`;

/** The browser: follows Supabase's redirect back to the app and reads the page it gets. */
const browser = (seen, extra) => async (url) => {
  const target = new URL(url);
  seen.authorize = target;
  const back = new URL(target.searchParams.get('redirect_to'));
  for (const [k, v] of Object.entries(extra)) back.searchParams.set(k, v);
  seen.page = fetch(back).then((r) => r.text());
};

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
  test.each(['google', 'github'])('sign-in with %s: the browser brings a code, only this app can redeem it', async (provider) => {
    const calls = [];
    const seen = {};
    const file = tempFile();
    const account = makeAccount({
      file,
      openExternal: browser(seen, { code: 'one-time' }),
      fetch: fakeFetch({ [TOKEN]: response(200, { access_token: 'at-new', refresh_token: 'rt-new', expires_in: 3600 }), 'GET /v1/me': response(200, ME) }, calls),
    });
    const result = await account.signInWithProvider(provider);
    expect(result.ok).toBe(true);
    expect(account.status()).toMatchObject({ signedIn: true, signingIn: null, user: { email: 'ada@impulse.test' } });
    expect(await seen.page).toContain('signed in');

    expect(seen.authorize.origin + seen.authorize.pathname).toBe(`${SUPA.url}/auth/v1/authorize`);
    expect(seen.authorize.searchParams.get('provider')).toBe(provider);
    expect(seen.authorize.searchParams.get('code_challenge_method')).toBe('s256');
    const token = calls.find((c) => c.path.includes('grant_type=pkce'));
    expect(token.headers.apikey).toBe('test-anon');
    expect(token.body.auth_code).toBe('one-time');
    expect(crypto.createHash('sha256').update(token.body.code_verifier).digest('base64url')).toBe(seen.authorize.searchParams.get('code_challenge'));

    // Kept encrypted, and there after a restart.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(saved).toMatchObject({ v: 2, encrypted: true });
    expect(saved.session).not.toContain('at-new');
    const again = new CloudAccount({ baseURL: BASE, file, safeStorage, fetch: fakeFetch({}) });
    expect(again.sessionToken()).toBe('at-new');
    expect(again.status().signedIn).toBe(true);
  });

  test('a server without Supabase set up says so, not that the internet is down', async () => {
    const account = new CloudAccount({ baseURL: BASE, file: tempFile(), safeStorage, fetch: fakeFetch({ 'GET /v1/config': response(200, { welcomeCredits: 200 }) }) });
    expect((await account.signInWithProvider('google')).error).toMatch(/isn't open yet/);
    account.fetch = async () => { throw new TypeError('fetch failed'); };
    account.serverConfig = null;
    expect((await account.signInWithProvider('google')).error).toMatch(/internet/);
  });

  test('a refused sign-in says why and signs nobody in', async () => {
    const seen = {};
    const account = makeAccount({ openExternal: browser(seen, { error: 'access_denied', error_description: 'The person said no' }), fetch: fakeFetch({}) });
    expect(await account.signInWithProvider('google')).toEqual({ ok: false, error: 'The person said no' });
    expect(await seen.page).toContain('Sign in again');
    expect(account.sessionToken()).toBeNull();
  });

  describe('keeping the session', () => {
    test('a token about to run out is replaced at Supabase, once, before the agent uses it', async () => {
      const calls = [];
      const account = makeAccount({ fetch: fakeFetch({ [TOKEN]: response(200, { access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 }) }, calls) });
      account.setSession({ ...SESSION, expires_at: NOW() + 30 });
      await Promise.all([account.ensureFresh(), account.ensureFresh()]);
      expect(calls.map((c) => c.url)).toEqual([`${SUPA.url}/auth/v1/token?grant_type=refresh_token`]);
      expect(calls[0].body).toEqual({ refresh_token: 'rt-456' });
      expect(account.sessionToken()).toBe('at-2');
      await account.ensureFresh();
      expect(calls).toHaveLength(1);
    });

    test('an expired token is replaced and the request sent again', async () => {
      const account = makeAccount({
        fetch: fakeFetch({
          [TOKEN]: response(200, { access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 }),
          'GET /v1/me': (init) => (init.headers.authorization === 'Bearer at-2' ? response(200, ME) : response(401, {})),
        }),
      });
      account.setSession(SESSION);
      await account.refresh();
      expect(account.status().signedIn).toBe(true);
      expect(account.sessionToken()).toBe('at-2');
    });

    test('a revoked session signs out; a server hiccup does not', async () => {
      const account = makeAccount({ fetch: fakeFetch({ [TOKEN]: response(500, {}) }) });
      account.setSession({ ...SESSION, expires_at: NOW() });
      await account.ensureFresh();
      expect(account.sessionToken()).toBe('at-123');
      account.fetch = fakeFetch({ [TOKEN]: response(400, { error_description: 'Refresh token revoked' }) });
      await account.ensureFresh();
      expect(account.sessionToken()).toBeNull();
    });
  });

  test('server 401 signs out locally; offline keeps the cached account', async () => {
    const account = makeAccount({
      fetch: fakeFetch({
        [TOKEN]: response(400, {}),
        'GET /v1/me': response(200, ME),
      }),
    });
    await account.adopt(SESSION);

    account.fetch = async () => { throw new TypeError('fetch failed'); };
    await account.refresh();
    expect(account.status()).toMatchObject({ signedIn: true, offline: true });

    account.fetch = fakeFetch({ 'GET /v1/me': response(401, {}) });
    await account.refresh();
    expect(account.status().signedIn).toBe(false);
    expect(account.sessionToken()).toBeNull();
  });

  test('cancel sign-in ends the wait', async () => {
    const account = makeAccount({
      fetch: fakeFetch({}),
      openExternal: async (url) => {
        const { port } = new URL(new URL(url).searchParams.get('redirect_to'));
        http.get(`http://127.0.0.1:${port}/callback?state=wrong&code=x`, (res) => {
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
