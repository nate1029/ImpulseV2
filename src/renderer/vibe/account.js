// The Impulse account in chat mode: sign-in dialog (Google, GitHub, email +
// password with an emailed code, password reset), the account menu, the
// credits popover and the dialog that asks for more. The session itself lives in the main
// process; this only shows its status.

import { add, avatar, fill, fmtCredits, h, icon, led, toast } from './dom.js';
import { ICON } from './icons.js';
import { closePopover, menu, popover } from './menu.js';
import { periodNoun, periodWords, refillWhen } from './credits-text.js';

const TRACE = '<svg class="v-trace" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true"><path class="grid" d="M0 20H400M50 0V40M100 0V40M150 0V40M200 0V40M250 0V40M300 0V40M350 0V40"/><path class="wave" d="M0 27H178L186 27L192 7L198 35L203 23L208 27H400"/></svg>';

/** A modal dialog with a focus trap. Returns { body, close }. */
export function openDialog({ label, wide = false, onClose } = {}) {
  const previous = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', keys, true);
    onClose?.();
    if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
  };
  const body = h('div', { class: 'v-dialog-body' });
  const dialog = h('div', { class: `v-dialog${wide ? ' wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    h('button', { type: 'button', class: 'v-icon-btn v-dialog-close', 'aria-label': 'Close', html: ICON.close, onclick: close }),
    h('div', { html: TRACE }),
    body);
  const overlay = h('div', { class: 'v-overlay' }, dialog);
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
  const keys = (e) => {
    if (e.key === 'Escape' && !document.querySelector('.v-pop')) {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const focusable = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select, textarea, a[href]')].filter((x) => x.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener('keydown', keys, true);
  document.body.append(overlay);
  return { body, dialog, close };
}

function field(label, attrs) {
  const input = h('input', { class: `v-text${attrs.code ? ' code' : ''}`, ...attrs, code: null });
  return { row: h('label', { class: 'v-field-row' }, h('span', { text: label }), input), input };
}

function errorBox() {
  const box = h('div', { class: 'v-error', role: 'alert', hidden: true }, led('red'), h('span'));
  return {
    el: box,
    show(message) {
      box.lastChild.textContent = message || '';
      box.hidden = !message;
    },
  };
}

/**
 * @param {{ api: typeof window.electronAPI, onSignedIn?: (status: object) => void }} deps
 */
export function createAccount({ api, onSignedIn }) {
  let status = { configured: false, signedIn: false };
  const listeners = new Set();
  const set = (next) => {
    const wasSignedIn = status.signedIn;
    status = next || status;
    listeners.forEach((fn) => fn(status));
    if (!wasSignedIn && status.signedIn) onSignedIn?.(status);
  };

  api.cloud.onStatus((next) => set(next));

  async function load() {
    set(await api.cloud.status().catch(() => status));
    if (status.signedIn) api.cloud.refresh().then(set).catch(() => {});
    return status;
  }

  // ── Sign-in dialog ─────────────────────────────────────────────────────
  let dialog = null;

  function openSignIn({ pendingPrompt = null, start = 'choose' } = {}) {
    dialog?.close();
    const d = openDialog({
      label: 'Sign in to Impulse',
      onClose: () => {
        if (status.signingIn) api.cloud.cancelSignIn().catch(() => {});
        dialog = null;
      },
    });
    dialog = d;
    const err = errorBox();

    const welcome = status.welcomeCredits
      ? `New accounts get ${status.welcomeCredits} free credits, then ${status.freeMonthlyCredits} more ${periodWords(status.freePeriodHours)}.`
      : 'Free to start. No card needed.';
    const note = pendingPrompt
      ? h('div', { class: 'v-pending-note' }, icon(ICON.checkSmall), h('span', {}, 'Your message is kept and sends as soon as you\'re in: ', h('q', { text: pendingPrompt.length > 90 ? `${pendingPrompt.slice(0, 88)}…` : pendingPrompt })))
      : null;

    const busy = (button, on, text) => {
      button.disabled = on;
      if (text) button.textContent = on ? text : button.dataset.label;
    };

    async function finished(result) {
      if (result?.ok) {
        d.close();
        toast(`Signed in as ${result.status?.user?.email || 'you'}`);
        return true;
      }
      return false;
    }

    // Bring your own key: works with or without Impulse Cloud.
    function keyForm() {
      const keyErr = errorBox();
      const k = field('API key', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-… (OpenAI) or sk-ant-… (Anthropic)' });
      const submit = h('button', { type: 'submit', class: 'v-btn block', text: 'Use my key', dataset: { label: 'Use my key' } });
      const form = h('form', { class: 'v-form', novalidate: true }, k.row, submit, keyErr.el);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        busy(submit, true, 'Checking…');
        const result = await api.ai.ownKey.set(k.input.value).catch((x) => ({ success: false, error: x?.message }));
        busy(submit, false, 'Checking…');
        if (!result?.success) return keyErr.show(result?.error || 'Could not use that key.');
        d.close();
        toast(`Using your ${result.vendor === 'claude' ? 'Anthropic' : 'OpenAI'} key. It stays on this computer.`);
        onSignedIn?.(status);
      });
      return h('div', { class: 'v-form' },
        h('div', { class: 'v-or', text: 'or use your own API key' }),
        h('p', { class: 'v-sub', text: 'Calls go straight from this computer to OpenAI or Anthropic, billed to you. The key is stored encrypted on this machine.' }),
        form);
    }

    function show(step) {
      fill(d.body);
      err.show('');

      if (!status.configured) {
        add(d.body,
          h('h2', { text: pendingPrompt ? 'Add an API key to send this' : 'Use your own API key' }),
          h('p', { class: 'v-sub', text: 'This build has no Impulse Cloud address, so accounts and credits are off. Paste your own key to use the AI.' }),
          note,
          keyForm());
        requestAnimationFrame(() => d.body.querySelector('input')?.focus());
        return;
      }

      if (step === 'choose') {
        const google = h('button', { type: 'button', class: 'v-btn block', onclick: () => provider('google') }, icon(ICON.google), 'Continue with Google');
        const github = h('button', { type: 'button', class: 'v-btn block', onclick: () => provider('github') }, icon(ICON.github), 'Continue with GitHub');
        add(d.body, 
          h('h2', { text: pendingPrompt ? 'Sign in to send this' : 'Sign in to Impulse' }),
          h('p', { class: 'v-sub', text: welcome }),
          note,
          h('div', { class: 'v-form' }, google, github),
          err.el,
          keyForm());
        requestAnimationFrame(() => google.focus());
        return;
      }

      if (step === 'browser') {
        const name = dialog.provider === 'github' ? 'GitHub' : 'Google';
        add(d.body, 
          h('div', { class: 'v-waiting' },
            led('amber', { pulse: true }),
            h('h2', { text: `Continue in your browser` }),
            h('p', { class: 'v-sub', text: `Finish signing in with ${name} in the browser window that just opened. Impulse comes back here on its own.` }),
            h('div', { class: 'v-answer-actions' },
              h('button', { type: 'button', class: 'v-btn', text: 'Open it again', onclick: () => provider(dialog.provider) }),
              h('button', { type: 'button', class: 'v-btn ghost', text: 'Use another way', onclick: () => { api.cloud.cancelSignIn(); show('choose'); } }))),
          err.el);
      }
    }

    async function provider(which) {
      dialog.provider = which;
      show('browser');
      const result = await api.cloud.signInWithProvider(which);
      if (dialog !== d) return;
      if (await finished(result)) return;
      if (result?.cancelled) return;
      show('choose');
      err.show(result?.error || 'The sign-in didn\'t finish.');
    }

    show(start);
    return d;
  }

  // ── More credits ───────────────────────────────────────────────────────
  function openMoreCredits() {
    const d = openDialog({ label: 'More credits' });
    const err = errorBox();
    const message = h('textarea', { class: 'v-text', rows: '4', maxlength: '500', required: true });
    const submit = h('button', { type: 'submit', class: 'v-btn primary block', text: 'Contact us' });
    const form = h('form', { class: 'v-form', novalidate: true },
      h('label', { class: 'v-field-row' }, h('span', { text: 'What are you building, and how much do you need?' }), message),
      submit, err.el);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      submit.disabled = true;
      const res = await api.cloud.askForCredits(message.value).catch((x) => ({ ok: false, error: x?.message }));
      submit.disabled = false;
      if (!res?.ok) return err.show(res?.error || 'Could not send your message.');
      d.close();
      toast('Sent. The Impulse team has your message and your email address.');
    });
    add(d.body,
      h('h2', { text: 'Need more credits?' }),
      h('p', { class: 'v-sub', text: 'Send us a message and we can add credits to your account.' }),
      form);
    requestAnimationFrame(() => message.focus());
  }

  // ── Credits popover ────────────────────────────────────────────────────
  function creditsPopover(anchor) {
    const c = status.credits;
    if (!status.signedIn || !c) {
      openSignIn();
      return;
    }
    const share = c.monthly > 0 ? Math.max(0, Math.min(1, c.planCredits / c.monthly)) : 0;
    const level = c.remaining <= 0 ? 'empty' : c.remaining < Math.max(10, c.monthly * 0.15) ? 'low' : '';
    const renews = refillWhen(c.periodEnd, c.periodHours);
    const body = h('div', { class: 'v-usage' },
      h('div', { class: 'v-usage-top' }, h('span', { class: 'v-label', text: 'Credits left' }), h('span', { class: 'v-label', text: `${c.planName} plan` })),
      h('div', { class: 'v-usage-num', text: fmtCredits(c.remaining) }),
      h('div', { class: 'v-meter', dataset: { level }, role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(c.monthly), 'aria-valuenow': String(Math.max(0, c.planCredits)), 'aria-label': `Plan credits ${c.periodHours ? 'this period' : 'this month'}` },
        h('span', { style: `width:${share * 100}%` })),
      h('dl', {},
        h('dt', { text: periodNoun(c.periodHours) }), h('dd', { text: `${fmtCredits(Math.max(0, c.planCredits))} of ${c.monthly}` }),
        h('dt', { text: 'Bonus (never expire)' }), h('dd', { text: fmtCredits(c.bonusCredits) }),
        h('dt', { text: 'Refills' }), h('dd', { text: renews })),
      h('div', { class: 'v-answer-actions' },
        h('button', { type: 'button', class: `v-btn${c.plan === 'free' ? ' primary' : ''}`, text: 'Get more credits', onclick: () => { closePopover(); openMoreCredits(); } })));
    popover(anchor, body, { align: 'end', label: 'Credits', className: 'v-usage-pop' });
  }

  // ── Account menu ───────────────────────────────────────────────────────
  let learning = { share: true, fixes: 0, shared: 0 };
  api.learning?.status?.().then((res) => { if (res?.success) learning = res.data; }).catch(() => {});
  function accountMenu(anchor, extra = []) {
    // Signed out: straight to sign-in (a one-item menu would only add a click).
    if (!status.signedIn && status.configured && !extra.length) {
      openSignIn();
      return;
    }
    if (!status.signedIn) {
      menu(anchor, [
        { label: 'Sign in or create an account', icon: ICON.user, onSelect: () => openSignIn() },
        ...extra,
      ], { label: 'Account', side: 'top' });
      return;
    }
    const u = status.user;
    const header = h('div', { class: 'v-item', style: 'cursor:default' }, avatar(u),
      h('span', { class: 'v-item-text' }, h('span', { class: 'v-item-title', text: u.name || u.email }), h('span', { class: 'v-item-sub', text: u.email })));
    menu(anchor, [
      { element: header },
      { separator: true },
      { label: 'Get more credits', icon: ICON.bolt, meta: status.credits ? fmtCredits(status.credits.remaining) : null, onSelect: () => openMoreCredits() },
      {
        label: learning.share ? 'Sharing fixes: on' : 'Sharing fixes: off',
        icon: ICON.checkSmall,
        sub: learning.share ? 'Fixes and unsolved errors help everyone. Your sketch stays private.' : 'Fixes stay on this computer',
        onSelect: async () => {
          const res = await api.learning?.setShare?.(!learning.share).catch(() => null);
          if (res?.success) { learning = res.data; toast(learning.share ? 'Sharing fixes is on' : 'Sharing fixes is off'); }
        },
      },
      status.projectSharing ? {
        label: learning.shareProjects ? 'Sharing finished projects: on' : 'Sharing finished projects: off',
        icon: ICON.checkSmall,
        sub: learning.shareProjects ? 'Sketches that passed their checks, and what you asked for' : 'Your sketches stay on this computer',
        onSelect: async () => {
          const res = await api.learning?.setShareProjects?.(!learning.shareProjects).catch(() => null);
          if (res?.success) { learning = res.data; toast(learning.shareProjects ? 'Sharing finished projects is on' : 'Sharing finished projects is off'); }
        },
      } : null,
      status.isAdmin ? { label: 'Admin console', icon: ICON.shield, sub: 'Opens in your browser', onSelect: () => api.cloud.openAdmin() } : null,
      ...extra,
      { separator: true },
      { label: 'Sign out', icon: ICON.signOut, onSelect: async () => { await api.cloud.signOut(); toast('Signed out'); } },
    ], { label: 'Account', side: 'top' });
  }

  return {
    get status() { return status; },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    load,
    refresh: async () => set(await api.cloud.refresh().catch(() => status)),
    openSignIn,
    openMoreCredits,
    creditsPopover,
    accountMenu,
  };
}
