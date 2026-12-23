const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);

const next = /^\/(?!\/)[\w\-./?=&%]*$/.test(params.get('next') || '') ? params.get('next') : '/account/';

let supa = null;

function show(step) {
  for (const el of document.querySelectorAll('.step')) el.hidden = el.dataset.step !== step;
  setError('');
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
  return msg;
}

async function startProvider(provider) {
  busy(`Opening ${provider === 'github' ? 'GitHub' : 'Google'}…`);
  if (!supa) { show('choose'); setError('Sign-in isn\'t set up.'); return; }
  const redirectTo = `${location.origin}${next}`;
  const { error } = await supa.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error) { show('choose'); setError(friendly(error)); }
}

function wire() {
  document.addEventListener('click', (e) => {
    const provider = e.target.closest('[data-provider]');
    if (provider) startProvider(provider.dataset.provider);
  });
}

async function init() {
  wire();
  let config = {};
  try { config = await (await fetch('/v1/config')).json(); } catch { /* said below: sign-in isn't set up */ }
  if (config.supabase?.url && config.supabase?.anonKey) {
    supa = window.supabase.createClient(config.supabase.url, config.supabase.anonKey, { auth: { flowType: 'pkce' } });
  }
  const hasProviders = !!supa;
  document.querySelector('[data-provider="google"]').hidden = !hasProviders;
  document.querySelector('[data-provider="github"]').hidden = !hasProviders;
  if (config.welcomeCredits) {
    const h = Number(config.freePeriodHours);
    const every = h > 0 ? (h === 1 ? 'every hour' : h % 24 === 0 ? (h === 24 ? 'every day' : `every ${h / 24} days`) : `every ${h} hours`) : 'every month';
    $('#chooseSub').textContent = `${config.welcomeCredits} free credits to start, then ${config.freeMonthlyCredits} ${every}. No card needed.`;
  }

  if (params.get('error')) {
    show('choose');
    setError('That sign-in didn\'t finish. Try again.');
    return;
  }

  if (!hasProviders) {
    show('choose');
    setError('Sign-in isn\'t set up on this server yet.');
    return;
  }

  const { data: { session } } = await supa.auth.getSession();
  if (session) {
    location.replace(next);
    return;
  }
  show('choose');
}

init();
