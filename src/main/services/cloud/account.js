/**
 * The signed-in Impulse account on this computer: sign-in with Google or
 * GitHub in the browser (Supabase Auth, OAuth with PKCE), the session (encrypted
 * with the OS keychain via safeStorage), and the account's plan and credits
 * from Impulse Cloud. The renderer only ever sees status(),
 * never the token.
 * @module main/services/cloud/account
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const { listenForCode } = require('./loopback');

const TIMEOUT_MS = 15000;
/** A turn of the agent can take minutes: it starts with a token good for longer than that. */
const FRESH_FOR_S = 10 * 60;

function friendly(data, status) {
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  const msg = data?.error_description || data?.msg || data?.message || data?.error?.message || '';
  if (msg.includes('banned') || msg.includes('suspended')) return 'This account is suspended.';
  return msg || 'Something went wrong. Try again.';
}

class CloudAccount extends EventEmitter {
  /**
   * @param {{
   *   baseURL: string | null,
   *   file: string,
   *   safeStorage?: { isEncryptionAvailable(): boolean, encryptString(s: string): Buffer, decryptString(b: Buffer): string },
   *   openExternal?: (url: string) => Promise<void>,
   *   fetch?: typeof fetch,
   *   version?: string,
   * }} opts
   */
  constructor({ baseURL, file, safeStorage = null, openExternal = async () => {}, fetch: fetchImpl = fetch, version = '0.0.0' }) {
    super();
    this.baseURL = baseURL;
    this.file = file;
    this.safeStorage = safeStorage;
    this.openExternal = openExternal;
    this.fetch = fetchImpl;
    this.version = version;
    this.session = null;
    this.me = null;
    this._refreshTimer = null;
    this.serverConfig = null;
    this.offline = false;
    this.pendingSignIn = null;
    this.refreshing = null;
    this.load();
  }

  // ── token storage ────────────────────────────────────────────────────────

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

  setSession(session) {
    this.session = session || null;
    if (!session) { this.me = null; clearTimeout(this._refreshTimer); }
    this.persist();
  }

  get token() { return this.session?.access_token || null; }

  /** The session token, for the AI provider. */
  sessionToken() {
    return this.session?.access_token || null;
  }

  // ── HTTP ─────────────────────────────────────────────────────────────────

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
      try { data = await res.json(); } catch { /* an empty or non-JSON answer */ }
      return { ok: res.ok, status: res.status, data, headers: res.headers, error: res.ok ? null : friendly(data, res.status) };
    };
    let result;
    try { result = await doFetch(); } catch {
      return { ok: false, status: 0, data: null, offline: true, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
    if (result.status === 401 && auth && this.session?.refresh_token) {
      await this._doRefresh();
      if (this.session?.access_token) {
        try { return await doFetch(); } catch {
          return { ok: false, status: 0, data: null, offline: true, error: 'Can\'t reach Impulse. Check your internet connection.' };
        }
      }
    }
    return result;
  }

  _scheduleRefresh() {
    clearTimeout(this._refreshTimer);
    const exp = this.session?.expires_at;
    if (!exp) return;
    const delay = Math.max(0, exp * 1000 - Date.now() - 60000);
    this._refreshTimer = setTimeout(() => this._doRefresh(), delay);
    this._refreshTimer.unref?.();
  }

  /** Ask Supabase for a session: a sign-in's code (pkce), or the next one (refresh_token). */
  async _token(grantType, body) {
    const supabase = (await this.config())?.supabase;
    if (!supabase?.url) return { ok: false, status: 0, error: 'Can\'t reach Impulse. Check your internet connection.' };
    try {
      const res = await this.fetch(`${supabase.url}/auth/v1/token?grant_type=${grantType}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: supabase.anonKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.access_token) return { ok: false, status: res.status, error: friendly(data, res.status) };
      return {
        ok: true,
        status: res.status,
        session: {
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          expires_at: Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
        },
      };
    } catch {
      return { ok: false, status: 0, error: 'Can\'t reach Impulse. Check your internet connection.' };
    }
  }

  async _doRefresh() {
    if (!this.session?.refresh_token) return;
    this._refreshing ??= (async () => {
      const before = this.session;
      const res = await this._token('refresh_token', { refresh_token: before.refresh_token });
      // Signed out, or in as someone else, while this was on its way.
      if (this.session !== before) return;
      if (res.ok) {
        this.session = res.session;
        this.persist();
        this._scheduleRefresh();
      } else if (res.status === 400 || res.status === 401 || res.status === 403) {
        this.setSession(null);
        this.changed();
      }
    })().finally(() => { this._refreshing = null; });
    await this._refreshing;
  }

  /** Before work that uses the token: replace it when it is about to run out (the computer slept, say). */
  async ensureFresh() {
    if (this.session?.expires_at && this.session.expires_at - Date.now() / 1000 < FRESH_FOR_S) await this._doRefresh();
  }

  // ── learning from fixes ──────────────────────────────────────────────────

  /** Send one fix record (already redacted by FixCapture). */
  async shareFix(fix) {
    if (!this.token) return { ok: false, error: 'Not signed in.' };
    const body = {
      hash: fix.hash, signature: fix.signature, kind: fix.kind, failureCode: fix.failureCode, board: fix.board, core: fix.core,
      coreVersion: fix.coreVersion, libraries: fix.libraries, errorExcerpt: fix.errorExcerpt, diff: fix.diff, fixedBy: fix.fixedBy, model: fix.model,
      explained: !!fix.explained,
    };
    return this.request('POST', '/v1/learn/fixes', { body });
  }

  /**
   * Fixes other people found for this error (same board first) and, given the
   * error's text (redacted), for errors like it.
   */
  async knownFixes(hash, board = null, excerpt = '') {
    if (!this.token || !/^[a-f0-9]{8,32}$/.test(String(hash || ''))) return { ok: false, data: null };
    return this.request('POST', '/v1/learn/known', { body: { hash, board, excerpt } });
  }

  /** A problem nobody got past: its signature, board and libraries. Never code. */
  async shareUnsolved(u) {
    if (!this.token) return { ok: false, error: 'Not signed in.' };
    const body = {
      hash: u.hash, signature: u.signature, kind: u.kind, failureCode: u.failureCode, board: u.board, core: u.core, coreVersion: u.coreVersion,
      libraries: u.libraries, errorExcerpt: u.errorExcerpt, ended: u.ended, attempts: u.attempts, model: u.model,
    };
    return this.request('POST', '/v1/learn/unsolved', { body });
  }

  /** Whether a known fix worked here, so good ones rise and bad ones are dropped. */
  async fixOutcome({ hash, diffHash, worked, board }) {
    if (!this.token) return { ok: false, error: 'Not signed in.' };
    return this.request('POST', '/v1/learn/outcome', { body: { hash, diffHash, worked, board } });
  }

  /** A finished project, only when its owner switched that on. */
  async shareProject(project) {
    if (!this.token) return { ok: false, error: 'Not signed in.' };
    return this.request('POST', '/v1/learn/recipes', { body: project });
  }

  /** Approved projects of other people that do something like `task`. */
  async projectsLike(task, board) {
    if (!this.token) return { ok: false, data: null };
    return this.request('POST', '/v1/learn/recipes/find', { body: { task, board } });
  }

  /** The fixes most people need, for this computer's own copy. */
  async commonFixes() {
    if (!this.token) return { ok: false, data: null };
    return this.request('GET', '/v1/knowledge/manifest');
  }

  // ── state ────────────────────────────────────────────────────────────────

  status() {
    const me = this.me;
    return {
      configured: !!this.baseURL,
      signedIn: !!this.session?.access_token && !!me,
      offline: this.offline,
      user: me?.user || null,
      credits: me?.credits || null,
      needsVerification: !!me?.needsVerification,
      isAdmin: !!me?.isAdmin,
      announcement: me?.announcement || null,
      maintenance: !!me?.maintenance,
      projectSharing: !!me?.projectSharing,
      supabase: this.serverConfig?.supabase || null,
      welcomeCredits: this.serverConfig?.welcomeCredits ?? null,
      freeMonthlyCredits: this.serverConfig?.freeMonthlyCredits ?? null,
      freePeriodHours: this.serverConfig?.freePeriodHours ?? null,
      adminURL: this.baseURL ? `${this.baseURL}/admin/` : null,
      signingIn: this.pendingSignIn ? this.pendingSignIn.provider : null,
    };
  }

  changed() {
    this.emit('change', this.status());
  }

  /** Sign-in methods the server offers (cached). */
  async config() {
    if (this.serverConfig?.supabase) return this.serverConfig;
    const res = await this.request('GET', '/v1/config', { auth: false });
    if (res.ok) {
      this.serverConfig = res.data;
      this.changed();
    }
    return this.serverConfig;
  }

  /** Re-read the account (plan, credits). Signs out locally when the session is gone. */
  async refresh() {
    if (!this.session?.access_token) return this.status();
    this.refreshing ??= (async () => {
      const res = await this.request('GET', '/v1/me');
      if (res.ok) {
        this.me = res.data;
        this.offline = false;
        this.persist();
      } else if (res.status === 401 || res.status === 403) {
        this.setSession(null);
        this.offline = false;
      } else if (res.offline) {
        this.offline = true;
      }
      this.changed();
      return this.status();
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async adopt(session) {
    this.setSession(session);
    this._scheduleRefresh();
    await this.refresh();
    if (!this.me) return { ok: false, error: 'Signed in, but your account could not be loaded. Try again.' };
    return { ok: true, status: this.status() };
  }

  // ── Google / GitHub through the browser ──────────────────────────────────

  async signInWithProvider(provider) {
    if (!['google', 'github'].includes(provider)) return { ok: false, error: 'Unknown sign-in method.' };
    if (!this.baseURL) return { ok: false, error: 'Impulse Cloud isn\'t set up in this build.' };
    this.cancelSignIn();
    const supabase = (await this.config())?.supabase;
    if (!supabase?.url || !supabase.anonKey) {
      return { ok: false, error: this.serverConfig ? 'Sign-in isn\'t open yet. You can use your own key meanwhile.' : 'Can\'t reach Impulse. Check your internet connection and try again.' };
    }
    const state = crypto.randomBytes(16).toString('base64url');
    // PKCE: the browser brings back a one-time code that only this app's
    // verifier can redeem, so no token ever passes through an address bar.
    const verifier = crypto.randomBytes(32).toString('base64url');
    let listener;
    try {
      listener = await listenForCode({ state });
    } catch {
      return { ok: false, error: 'Impulse couldn\'t open a local port for the sign-in. Try again.' };
    }
    const pending = { provider, listener };
    this.pendingSignIn = pending;
    this.changed();
    try {
      await this.openExternal(`${supabase.url}/auth/v1/authorize?${new URLSearchParams({
        provider,
        redirect_to: `http://127.0.0.1:${listener.port}/callback?state=${state}`,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 's256',
      })}`);
      const { params, finish } = await listener.code;
      const code = params.get('code');
      if (!code) {
        finish(false);
        return { ok: false, error: params.get('error_description') || 'The sign-in didn\'t finish. Try again.' };
      }
      const res = await this._token('pkce', { auth_code: code, code_verifier: verifier });
      const result = res.ok ? await this.adopt(res.session) : { ok: false, error: res.error };
      finish(result.ok);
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

  cancelSignIn() {
    const pending = this.pendingSignIn;
    this.pendingSignIn = null;
    pending?.listener.cancel();
  }

  async signOut() {
    this.cancelSignIn();
    if (this.session?.access_token) {
      const supaUrl = this.serverConfig?.supabase?.url;
      const anonKey = this.serverConfig?.supabase?.anonKey;
      if (supaUrl && anonKey) {
        this.fetch(`${supaUrl}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: anonKey, authorization: `Bearer ${this.session.access_token}` },
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});
      }
    }
    this.setSession(null);
    this.offline = false;
    this.changed();
    return { ok: true, status: this.status() };
  }

  // ── account data ─────────────────────────────────────────────────────────

  async usage(days = 30) {
    const res = await this.request('GET', `/v1/usage?days=${Math.max(1, Math.min(90, Number(days) || 30))}`);
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  }

  async models() {
    const res = await this.request('GET', '/v1/models');
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  }

  /** Which model answers a kind of work now: the server decides, the person sees "Impulse AI". */
  async route(kind = 'agent', escalate = 0) {
    const res = await this.request('POST', '/v1/route', { body: { kind, escalate } });
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error, status: res.status };
  }

  /** A message to the Impulse team; it shows up in the admin console. */
  async askForCredits(note) {
    const res = await this.request('POST', '/v1/upgrade-request', { body: { plan: 'credits', note } });
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  }
}

module.exports = { CloudAccount, friendly };
