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
