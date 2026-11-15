/**
 * The signed-in Impulse account on this computer: sign-in (email + password
 * with an emailed code, or Google/GitHub through the browser), the session
 * token (encrypted with the OS keychain via safeStorage), and the account's
 * plan and credits from Impulse Cloud. The renderer only ever sees status(),
 * never the token.
 * @module main/services/cloud/account
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const { listenForCode } = require('./loopback');

const TIMEOUT_MS = 15000;

function friendly(data, status) {
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  const msg = data?.error_description || data?.msg || data?.message || data?.error?.message || '';
  if (msg.includes('Invalid') || msg.includes('invalid') || msg.includes('expired')) return 'That code isn\'t right or has expired.';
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
      try { data = await res.json(); } catch {}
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

  async _doRefresh() {
    if (!this.session?.refresh_token) return;
    if (this._refreshing) return this._refreshing;
    this._refreshing = (async () => {
      const res = await this.request('POST', '/auth/v1/token?grant_type=refresh_token',
        { body: { refresh_token: this.session.refresh_token }, auth: false });
      if (res.ok && res.data?.access_token) {
        this.session = { ...this.session, ...res.data };
        this.persist();
        this._scheduleRefresh();
      } else if (res.status === 400 || res.status === 401) {
        this.setSession(null);
        this.changed();
      }
    })().finally(() => { this._refreshing = null; });
    return this._refreshing;
  }

  // ── learning from fixes ──────────────────────────────────────────────────

  /** Send one fix record (already redacted by FixCapture). */
  async shareFix(fix) {
    if (!this.token) return { ok: false, error: 'Not signed in.' };
    const body = {
      hash: fix.hash, signature: fix.signature, kind: fix.kind, failureCode: fix.failureCode, board: fix.board, core: fix.core,
      coreVersion: fix.coreVersion, libraries: fix.libraries, errorExcerpt: fix.errorExcerpt, diff: fix.diff, fixedBy: fix.fixedBy, model: fix.model,
    };
    return this.request('POST', '/v1/learn/fixes', { body });
  }

  /** Fixes other people found for this error (same board first). */
  async knownFixes(hash, board = null) {
    if (!this.token || !/^[a-f0-9]{8,32}$/.test(String(hash || ''))) return { ok: false, data: null };
    const q = new URLSearchParams({ hash });
    if (board) q.set('board', board);
    return this.request('GET', `/v1/learn/fixes?${q}`);
  }

  /** The most common errors and their fixes (cached an hour). */
  async learningManifest() {
    if (!this.token) return null;
    if (this.manifest && Date.now() - this.manifest.at < 60 * 60 * 1000) return this.manifest.value;
    const res = await this.request('GET', '/v1/knowledge/manifest');
    if (res.ok) this.manifest = { at: Date.now(), value: res.data };
    return res.ok ? res.data : this.manifest?.value || null;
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
    if (this.serverConfig) return this.serverConfig;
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

  // ── Google / GitHub through the browser ──────────────────────────────────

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

  async plans() {
    const res = await this.request('GET', '/v1/plans');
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

  async requestUpgrade(plan, note) {
    const res = await this.request('POST', '/v1/upgrade-request', { body: { plan, note } });
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  }
}

module.exports = { CloudAccount, friendly };
