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

  if (params.get('provider_done') === '1' && supa) {
    busy('Finishing sign-in…');
    const { data: { session } } = await supa.auth.getSession();
    if (session) {
      if (finishDesktop(session)) return;
      const { data: { user } } = await supa.auth.getUser();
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

  if (!desktop && supa) {
    const { data: { session } } = await supa.auth.getSession();
    if (session) {
      const { data: { user } } = await supa.auth.getUser();
      finish(user);
      return;
    }
  }
  show('choose');
}

init();
