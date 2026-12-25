// Chat mode's small motions, chosen by the owner (docs/design/chat-mode.md,
// "Motion"). Each says something: working, arriving, done. Every one stops by
// itself when its element leaves the page, and none runs with reduced motion.

import { h, icon } from './dom.js';
import { ICON } from './icons.js';

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/** Runs `step` every `ms` until `el` has left the page (it may join it a little later). */
function whileShown(el, ms, step) {
  let joined = false;
  const timer = setInterval(() => {
    if (el.isConnected) joined = true;
    else if (joined) { clearInterval(timer); return; }
    if (!document.hidden) step();
  }, ms);
}

/* ── Working: sixteen little discs that turn over, like the website's sign ── */

const PICTURES = [0x0660, 0x9009, 0xF00F, 0x6996, 0x0FF0, 0x9669];
export function flipDiscs() {
  const discs = Array.from({ length: 16 }, () => h('i'));
  const el = h('span', { class: 'v-discs16', 'aria-hidden': 'true' }, discs);
  let n = 0;
  const turn = () => {
    const picture = PICTURES[n++ % PICTURES.length];
    discs.forEach((d, i) => d.classList.toggle('on', !!((picture >> i) & 1)));
  };
  turn();
  if (!still()) whileShown(el, 620, turn);
  return el;
}

/**
 * What is happening, as a short stack: the current words are clear, with a
 * light passing over them; the ones before move up and fade.
 */
export function wordStack(first) {
  const el = h('span', { class: 'v-stack' }, h('span', { class: 'v-now', text: first }));
  return {
    el,
    get text() { return el.querySelector('.v-now').textContent; },
    say(text) {
      const now = el.querySelector('.v-now');
      if (now.textContent === text) return;
      el.querySelector('.v-before')?.remove();
      now.className = 'v-before';
      now.setAttribute('aria-hidden', 'true');
      el.append(h('span', { class: 'v-now', text }));
    },
  };
}

/* ── A build: two rows of discs turn blue as it gets on ── */

const COLUMNS = 24;
export function discMeter() {
  const discs = Array.from({ length: COLUMNS * 2 }, () => h('i'));
  const el = h('div', { class: 'v-discs', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, discs);
  const show = (on) => discs.forEach((d, i) => d.classList.toggle('on', on(i % COLUMNS, i >= COLUMNS)));
  let percent = null;
  let at = 0;
  // Until there is a percentage, a few discs travel along.
  if (!still()) whileShown(el, 90, () => { if (percent === null) { at = (at + 1) % (COLUMNS + 6); show((x) => x < at && x >= at - 5); } });
  return {
    el,
    set(value) {
      percent = value;
      if (value === null) { el.removeAttribute('aria-valuenow'); show(() => false); return; }
      el.setAttribute('aria-valuenow', String(value));
      show((x, lower) => (x + (lower ? 0.5 : 0)) / COLUMNS < value / 100);
    },
  };
}

/* ── Arriving ── */

const INK_MS = 1100;
/** All words have arrived after this long; a long answer gets more, so that the eye can follow it down. */
const inkSpread = (words) => Math.min(6000, Math.max(1700, words * 20));
/**
 * The words of an answer arrive one after another in blue and dry to the text colour.
 * @returns {(() => Element|null) | undefined} the word arriving now; null once all have
 */
export function inkIn(prose) {
  if (still() || !prose) return;
  const texts = [];
  const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) if (walker.currentNode.data.trim() && !walker.currentNode.parentElement.closest('pre, button')) texts.push(walker.currentNode);
  const words = [];
  for (const node of texts) {
    const pieces = node.data.split(/(\s+)/).filter(Boolean).map((piece) => {
      if (!piece.trim()) return piece;
      const word = h('span', { class: 'v-ink', text: piece });
      words.push(word);
      return word;
    });
    node.replaceWith(...pieces);
  }
  const gap = Math.min(55, inkSpread(words.length) / Math.max(1, words.length));
  const began = performance.now();
  words.forEach((w, i) => { w.style.animationDelay = `${Math.round(i * gap)}ms`; });
  const code = [...prose.querySelectorAll('pre')];
  for (const block of code) block.classList.add('v-ink-block');
  // Back to plain text, so copying, searching and marking code see what they always saw.
  setTimeout(() => {
    for (const w of words) w.replaceWith(w.textContent);
    for (const block of code) block.classList.remove('v-ink-block');
    prose.normalize();
  }, words.length * gap + INK_MS + 60);
  return () => words[Math.floor((performance.now() - began) / gap)] || null;
}

/**
 * Keeps the newest of a conversation in view: it scrolls along with whatever
 * arrives. As soon as the person scrolls, it is theirs, until they are back at
 * the end or send something.
 * @param {HTMLElement} scroller
 * @param {HTMLElement} content  what grows inside it
 */
export function followEnd(scroller, content) {
  const END = 24;
  /** Room kept below the word that is arriving. */
  const AHEAD = 72;
  let on = true;
  let own = 0;
  let frame = 0;
  let last = 0;
  let leading = null;

  const end = () => scroller.scrollHeight - scroller.clientHeight;
  const set = (follow) => {
    on = follow;
    // While it follows, the browser must not move the page on its own as well.
    scroller.style.overflowAnchor = follow ? 'none' : '';
  };
  const go = (top) => { scroller.scrollTop = top; own = scroller.scrollTop; };
  const goal = () => {
    const word = leading?.();
    if (!word?.isConnected) { leading = null; return end(); }
    const below = word.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + AHEAD;
    return Math.min(end(), scroller.scrollTop + Math.max(0, below));
  };
  const step = (now) => {
    frame = 0;
    if (!on || content.hidden) return;
    const left = goal() - scroller.scrollTop;
    const dt = Math.min(50, now - last);
    last = now;
    if (left > 0.5) go(still() || left < 1.5 ? scroller.scrollTop + left : scroller.scrollTop + Math.max(1, left * (1 - Math.exp(-dt / 110))));
    if (left > 0.5 || leading) frame = requestAnimationFrame(step);
  };
  const wake = () => {
    if (!on || frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  };

  scroller.addEventListener('scroll', () => {
    if (Math.abs(scroller.scrollTop - own) <= 1) return;
    // Not our doing: a wheel, a key, the scroll bar.
    own = scroller.scrollTop;
    set(end() - own < END);
    wake();
  });
  // Upwards counts at once, however small the first movement is.
  scroller.addEventListener('wheel', (e) => { if (e.deltaY < 0 && end() > 0) set(false); }, { passive: true });
  const watch = new ResizeObserver(wake);
  watch.observe(content);
  watch.observe(scroller);
  set(true);

  return {
    /** Follow again, whatever was scrolled before: the person sent something. */
    start() { set(true); wake(); },
    /** To the end at once: a chat was opened. */
    jump() { leading = null; set(true); go(end()); wake(); },
    /** Follow `word()` until it gives null, then the end. */
    lead(word) { leading = word || null; wake(); },
  };
}

/** Something worked: its green light comes on and sends out one ring. */
export function lightUp(el) {
  el.querySelector('.v-led[data-state="green"]')?.setAttribute('data-lit', '');
  return el;
}

/* ── The message box ── */

/** Send becomes Stop, and back, by turning into it. */
export function morph(button, markup) {
  const old = button.firstElementChild;
  const next = icon(markup);
  next.classList.remove('v-ico');
  if (!old || still() || !button.isConnected) { button.replaceChildren(next); return; }
  for (const extra of [...button.children].slice(1)) extra.remove();
  button.append(next);
  old.animate([{ transform: 'none', opacity: 1 }, { transform: 'scale(0.3) rotate(45deg)', opacity: 0 }], { duration: 180, easing: EASE, fill: 'forwards' }).onfinish = () => old.remove();
  next.animate([{ transform: 'scale(0.3) rotate(-45deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: EASE });
}

const IDEAS = {
  build: ['Fade an LED with a knob', 'Beep when someone comes close', 'Water my plant when it is dry', 'Show the temperature on a small screen', 'Open the lid when I wave my hand'],
  learn: ['How does a servo know where to turn?', 'Why does my LED need a resistor?', 'What is PWM, in simple words?', 'Which pins can read a sensor?'],
};
/** The hint in an empty box rolls through small ideas. The real placeholder stays for screen readers. */
export function ideas(input) {
  const el = h('div', { class: 'v-ideas', 'aria-hidden': 'true' });
  let list = [];
  let n = 0;
  const put = (text, move) => {
    const old = el.lastElementChild;
    const next = h('span', { text });
    el.append(next);
    if (!move || !old) { old?.remove(); return; }
    old.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0 }], { duration: 320, easing: EASE, fill: 'forwards' }).onfinish = () => old.remove();
    next.animate([{ transform: 'translateY(100%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: EASE });
  };
  if (!still()) whileShown(el, 3600, () => { if (el.checkVisibility?.() ?? true) put(list[++n % list.length], true); });
  return {
    el,
    /** Which ideas, and whether to show them: only for a new chat with nothing typed yet. */
    show(mode, on) {
      // The mode's own words come first.
      if (input.placeholder !== list[0]) { list = [input.placeholder, ...(IDEAS[mode] || IDEAS.build)]; n = 0; el.replaceChildren(); put(list[0], false); }
      const visible = on && !still();
      el.hidden = !visible;
      input.toggleAttribute('data-ideas', visible);
    },
  };
}

/* ── Small touches ── */

/** The mark behind the pressed button of a switch, which slides to it. */
export function slideSwitch(group) {
  const place = () => {
    const on = group.querySelector('[aria-pressed="true"]');
    if (!on?.offsetWidth) return;
    group.style.setProperty('--v-at', `${on.offsetLeft}px`);
    group.style.setProperty('--v-wide', `${on.offsetWidth}px`);
    // The first placing is not a movement.
    if (!group.hasAttribute('data-placed')) requestAnimationFrame(() => group.setAttribute('data-placed', ''));
  };
  new ResizeObserver(place).observe(group);
  return place;
}

/** A number whose digits roll to their new value. Reads as plain text for everyone else. */
export function rollingNumber() {
  const el = h('span', { class: 'v-roll' });
  let shown = null;
  return {
    el,
    set(text) {
      if (text === shown) return;
      const before = shown;
      shown = text;
      if (before === null || still() || !el.isConnected) { el.textContent = text; return; }
      const from = before.padStart(text.length).slice(-text.length);
      el.replaceChildren(...[...text].map((c, i) => {
        const was = from[i];
        if (!/\d/.test(c) || !/\d/.test(was) || c === was) return h('span', { text: c });
        const down = Number(was) > Number(c);
        const strip = [];
        for (let d = Number(was); ; d += down ? -1 : 1) { strip.push(h('i', { text: String(d) })); if (d === Number(c)) break; }
        const column = h('b', {}, strip);
        column.animate([{ transform: 'none' }, { transform: `translateY(${-(strip.length - 1) * 100 / strip.length}%)` }], { duration: 700, easing: EASE, fill: 'forwards' });
        return h('span', {}, column);
      }));
      setTimeout(() => { if (shown === text) el.textContent = text; }, 760);
    },
  };
}

/**
 * Lets a list move instead of jump: a new row slides in from the left and the
 * others make room. Call it before the list changes; it returns what to call after.
 */
export function makeRoom(list) {
  const rows = () => new Map([...list.querySelectorAll('[data-chat]')].map((r) => [r.dataset.chat, r]));
  const before = new Map([...rows()].map(([id, r]) => [id, r.offsetTop]));
  return () => {
    if (still() || !before.size) return;
    const now = rows();
    const fresh = [...now.keys()].filter((id) => !before.has(id));
    // One new chat is an arrival; a whole new list is not.
    if (fresh.length !== 1) return;
    now.get(fresh[0]).animate([{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: 90, easing: EASE, fill: 'backwards' });
    for (const [id, row] of now) {
      const moved = before.has(id) ? before.get(id) - row.offsetTop : 0;
      if (moved) row.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 380, easing: EASE });
    }
  };
}

/** Opening Impulse: the mark draws itself once, over the window, and never in the way of a click. */
export function opening() {
  if (still()) return;
  const el = h('div', { class: 'v-opening', 'aria-hidden': 'true', html: ICON.mark });
  document.body.append(el);
  for (const p of el.querySelectorAll('path')) p.setAttribute('pathLength', '100');
  const done = () => el.remove();
  el.addEventListener('animationend', (e) => { if (e.target === el) done(); });
  // A window that opens in the background draws nothing, and must not stay covered.
  setTimeout(done, 2500);
}
