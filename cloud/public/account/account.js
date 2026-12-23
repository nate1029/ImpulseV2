// The signed-in person's page on the web: credits, recent use and a way to ask for more, from
// the same /v1 routes the desktop app reads.
const $ = (sel) => document.querySelector(sel);
let supa = null;

/** An element with text; never HTML, since names and models come from outside. */
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function status(message, bad = false) {
  const box = $('#status');
  box.hidden = !message;
  box.classList.toggle('error', bad);
  box.firstElementChild.className = bad ? 'led red' : 'led amber pulse';
  box.lastElementChild.textContent = message || '';
}

function toSignIn() {
  const failed = new URLSearchParams(location.search).has('error') ? '&error=1' : '';
  location.replace(`/sign-in/?next=/account/${failed}`);
}

async function api(path, body) {
  const { data: { session } } = await supa.auth.getSession();
  if (!session) { toSignIn(); return new Promise(() => {}); }
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${session.access_token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'Impulse is not answering. Try again in a minute.');
  return data;
}

const number = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 });
const every = (hours) => (!hours ? 'every month' : hours === 1 ? 'every hour' : hours === 24 ? 'every day' : `every ${hours} hours`);

function showCredits(c) {
  $('#remaining').textContent = number(c.remaining);
  const when = new Date(c.periodEnd).toLocaleString(undefined, c.periodHours
    ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'long' });
  const bonus = c.bonusCredits > 0 ? ` ${number(c.bonusCredits)} of your credits never expire.` : '';
  $('#creditsText').textContent = `${c.planName} plan: ${number(c.refillCredits)} credits ${every(c.periodHours)}, next on ${when}.${bonus}`;
}

function wireContact() {
  const form = $('#contact');
  const button = form.querySelector('button');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    button.disabled = true;
    try {
      await api('/v1/upgrade-request', { plan: 'credits', note: $('#message').value.trim() });
      form.reset();
      $('#contactNote').textContent = 'Sent. The Impulse team has your message and your email address.';
    } catch (error) {
      $('#contactNote').textContent = error.message;
    }
    button.disabled = false;
  });
}

function showUsage({ recent }) {
  $('#noUsage').hidden = recent.length > 0;
  $('#usage').hidden = recent.length === 0;
  $('#usage tbody').replaceChildren(...recent.map((r) => {
    const row = el('tr');
    row.append(
      el('td', new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })),
      el('td', r.model),
      el('td', number(r.credits), 'num'),
    );
    return row;
  }));
}

async function init() {
  const config = await (await fetch('/v1/config')).json();
  if (!config.supabase?.url) { status('Accounts are not set up on this server yet.', true); return; }
  supa = window.supabase.createClient(config.supabase.url, config.supabase.anonKey, { auth: { flowType: 'pkce' } });
  $('#getApp').href = `${config.website}/#download`;
  $('#signOut').addEventListener('click', async () => {
    await supa.auth.signOut({ scope: 'local' });
    location.replace('/sign-in/');
  });

  // First alone: it is what creates the credits of a new account.
  const me = await api('/v1/me');
  $('#who').textContent = me.user.email;
  $('#signOut').hidden = false;
  $('#adminLink').hidden = !me.isAdmin;
  showCredits(me.credits);
  showUsage(await api('/v1/usage'));
  wireContact();
  status('');
  $('#content').hidden = false;
}

init().catch((error) => {
  $('#signOut').hidden = !supa;
  status(error.message, true);
});
