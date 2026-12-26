// The dot style: letters and small pictures made of discs, like the website's
// flip-disc sign. One SVG, coloured by CSS, so themes and sizes need no code.

import { Grid, ICONS, textWidth, wrap } from '../../../website/src/lib/pixels.ts';
import { h } from './dom.js';

/** A grid as discs. Each column lights a little after the one before it (vibe.css › .v-dots). */
function dots(grid, { bed = true, cls = '' } = {}) {
  const row = (x, test) => Array.from({ length: grid.h }, (_, y) => (test(x, y) ? `M${x + 0.5} ${y + 0.5}h0` : '')).join('');
  const columns = Array.from({ length: grid.w }, (_, x) => x);
  const lit = columns.map((x) => {
    const d = row(x, (a, b) => grid.get(a, b));
    return d && `<path class="on" style="--i:${x}" d="${d}"/>`;
  }).join('');
  return h('span', {
    class: `v-dots ${cls}`, 'aria-hidden': 'true', style: `--cols:${grid.w}`,
    html: `<svg viewBox="0 0 ${grid.w} ${grid.h}">${bed ? `<path d="${columns.map((x) => row(x, () => true)).join('')}"/>` : ''}${lit}</svg>`,
  });
}

/** Words in the 5 × 7 pixel letters, broken into lines of at most `columns` discs. Say them as real text too. */
export function dotWords(text, { columns = Infinity, bed = true, cls = '' } = {}) {
  const pad = bed ? 1 : 0;
  const lines = wrap(text, columns);
  const w = Math.max(...lines.map((l) => textWidth(l)));
  const grid = new Grid(w + 2 * pad, lines.length * 9 - 2 + 2 * pad);
  lines.forEach((l, i) => grid.text(l, pad + Math.round((w - textWidth(l)) / 2), pad + i * 9));
  return dots(grid, { bed, cls });
}

/** One of the website's 16 × 16 pictures: say, wire, run, plug. */
export function dotPicture(name) {
  const grid = new Grid(16, 16);
  grid.art(ICONS[name], 0, 0);
  return dots(grid, { cls: 'picture' });
}

/** A heartbeat across the head of a dialog. */
export function dotPulse() {
  const grid = new Grid(60, 7);
  [[0, 4, 26, 4], [26, 4, 28, 1], [28, 1, 30, 6], [30, 6, 32, 4], [32, 4, 59, 4]].forEach((l) => grid.line(...l));
  return dots(grid, { cls: 'pulse' });
}

/** How much is left, as sixteen discs that empty from the top. */
export function dotLevel(share) {
  const on = Math.ceil(share * 16);
  return h('span', { class: 'v-discs16', 'aria-hidden': 'true' },
    Array.from({ length: 16 }, (_, i) => h('i', { class: (3 - Math.floor(i / 4)) * 4 + (i % 4) < on ? 'on' : '' })));
}
