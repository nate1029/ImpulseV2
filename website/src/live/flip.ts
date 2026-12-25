// 1. The flip-dot sign from the home page, showing numbers, names and small scenes.
import { dotAt, drawMark } from '../lib/mark'
import { Panel, words } from '../lib/panel'
import { textWidth, wrap, type Grid } from '../lib/pixels'
import { Clock, NAME, code, did, element, goalText, lastGoal, nextGoal, paint, put, someone, starPoints, still, toGo, type Arrival, type Counts, type Kind, type MakeTheme } from './kit'

const inside = (px: number, py: number, shape: [number, number][]) => {
  let within = false
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [xi, yi] = shape[i], [xj, yj] = shape[j]
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) within = !within
  }
  return within
}
function star(g: Grid, cx: number, cy: number, r: number) {
  const shape = starPoints(cx, cy, r, 0.5)
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if (inside(x + 0.5, y + 0.5, shape)) g.set(x, y)
}
function person(g: Grid, cx: number, cy: number, r: number) {
  for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy
    if (Math.hypot(dx, dy + r * 0.45) < r * 0.42 || (dy > r * 0.12 && dy < r * 0.85 && Math.hypot(dx / 1.05, dy - r * 0.85) < r * 0.78)) g.set(x, y)
  }
}
/** A name in one line as large as it fits, or in several, broken after - and _ where it can be. */
function nameLines(g: Grid, name: string, room: number): { lines: string[]; scale: number } {
  const w = g.w - 4
  const one = Math.floor(Math.min(w / textWidth(name), room / 7))
  if (one >= 1) return { lines: [name], scale: one }
  const parts = (name.match(/[^-_ ]*[-_ ]?/g) ?? [name]).filter(Boolean)
  for (let scale = Math.max(1, Math.floor(room / 16)); ; scale--) {
    const lines: string[] = []
    for (const part of parts) {
      const last = lines[lines.length - 1]
      if (last !== undefined && textWidth(last + part, scale) <= w) lines[lines.length - 1] = last + part
      else lines.push(...(textWidth(part, scale) <= w ? [part] : scale === 1 ? wrap(part, w, 1) : [part]))
    }
    if (scale === 1 || (lines.every(l => textWidth(l, scale) <= w) && lines.length * 9 * scale <= room)) return { lines, scale }
  }
}
const wide = (g: Grid) => g.w > g.h * 1.05
const middle = (g: Grid, text: string, x0: number, w: number, y: number, scale: number) => g.text(text, x0 + Math.round((w - textWidth(text, scale)) / 2), y, scale)

/** The impulse mark in discs: drawn small on a hidden canvas, then read back. */
const pad = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
function mark(g: Grid, x: number, y: number, size: number, turn: number) {
  pad.canvas.width = pad.canvas.height = size
  drawMark(pad, 0, 0, size, turn, 46)
  const { data } = pad.getImageData(0, 0, size, size)
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) if (data[(j * size + i) * 4 + 3] > 110) g.set(x + i, y + j)
  // At this size the travelling dot needs room of its own to be seen.
  const [dx, dy] = dotAt(turn), cx = x + size * (0.5 + dx * 330 / 692), cy = y + size * (0.5 - dy * 330 / 692)
  for (const [r, v] of [[size * 0.19, 0], [size * 0.115, 1]]) for (let j = -Math.ceil(r); j <= r; j++) for (let i = -Math.ceil(r); i <= r; i++) if (Math.hypot(i, j) <= r) g.set(cx + i, cy + j, v)
}

type Scene = (g: Grid, t: number) => void
const heartbeat: Scene = (g, t) => {
  const mid = Math.round(g.h * 0.5), step = Math.min(g.w * 0.6, 60)
  const level = (x: number) => { const p = ((x + t * 12) % step) / step * 10; return p > 3 && p < 7 ? (p < 4 ? p - 3 : p < 6 ? 5 - p : p - 7) : 0 }
  for (let x = 0; x < g.w; x++) g.line(x, mid - level(x) * g.h * 0.4, x, mid - level(x + 1) * g.h * 0.4, 1, 2)
}
const rain: Scene = (g, t) => {
  for (let x = 0; x < g.w; x++) {
    const speed = 14 + (x * 7919 % 13)
    const head = (t * speed + (x * 104729 % 97) / 97 * g.h * 1.6) % (g.h * 1.6)
    for (let k = 0; k < 5; k++) if (x % 2 === 0) g.set(x, head - k * 1.0)
  }
}
const lapping: Scene = (g, t) => {
  const size = Math.min(g.h - 6, Math.floor(g.w * (wide(g) ? 0.42 : 0.7)))
  const turn = (t / 2.2) % 1
  if (!wide(g)) return mark(g, (g.w - size) >> 1, Math.round(g.h * 0.12), size, turn), void middle(g, 'IMPULSE', 0, g.w, Math.round(g.h * 0.12) + size + 5, 1)
  const scale = Math.max(1, Math.floor((g.w - size - 12) / textWidth('IMPULSE')))
  const total = size + 6 + textWidth('IMPULSE', scale), x = (g.w - total) >> 1
  mark(g, x, (g.h - size) >> 1, size, turn)
  g.text('IMPULSE', x + size + 6, Math.round((g.h - 7 * scale) / 2), scale)
}
const twinkle: Scene = (g, t) => {
  for (let i = 0; i < 16; i++) {
    const life = (t * 0.7 + i / 16) % 1, seed = i * 53 + Math.floor(t * 0.7 + i / 16) * 17
    const r = Math.sin(life * Math.PI) * g.h * 0.13
    if (r > 1.4) star(g, (seed * 37 % 97) / 97 * g.w, (seed * 61 % 89) / 89 * g.h, r)
  }
}
const saying = (text: string): Scene => g => words(g, text)

export const flip: MakeTheme = (host, start) => {
  const el = element('scene s-flip', `<header>${NAME}</header><canvas aria-hidden="true"></canvas><footer>${code('star', 'Star us<br>on GitHub')}<p class="goal"></p>${code('join', 'Create your<br>account', 'right')}</footer>`)
  host.append(el)
  const clock = new Clock()
  let counts: Counts = { ...start }
  let scene: Scene | null = null
  let time = 0

  const block = (g: Grid, kind: Kind, x: number, y: number, w: number, h: number) => {
    const text = String(counts[kind])
    const scale = Math.max(1, Math.min(Math.floor((w - 4) / textWidth('8'.repeat(Math.max(3, text.length)))), Math.floor((h - 12) / 7.5)))
    const top = y + Math.round((h - (7 * scale + 10)) / 2)
    middle(g, text, x, w, top, scale)
    middle(g, kind === 'star' ? 'STARS' : 'USERS', x, w, top + 7 * scale + 3, 1)
  }
  const numbers = (g: Grid) => {
    const h = g.h - 3
    if (wide(g)) {
      block(g, 'star', 0, 0, g.w >> 1, h); block(g, 'user', g.w >> 1, 0, g.w >> 1, h)
      for (let y = 4; y < h - 4; y += 2) g.set(g.w >> 1, y)
    } else { block(g, 'star', 0, 0, g.w, h >> 1); block(g, 'user', 0, h >> 1, g.w, h >> 1) }
    // The last row is the way to the next goal.
    const from = lastGoal(counts.star), share = (counts.star - from) / (nextGoal(counts.star) - from)
    for (let x = 2; x < g.w - 2; x++) if (x % 2 === 0 || x < 2 + (g.w - 4) * share) g.set(x, g.h - 2)
  }
  const plus = (kind: Kind, text: string) => (g: Grid) => {
    const land = wide(g), r = Math.min(g.w * (land ? 0.23 : 0.36), g.h * (land ? 0.44 : 0.25))
    const scale = Math.max(1, Math.floor(Math.min(g.h * (land ? 0.62 : 0.34) / 7, g.w * (land ? 0.46 : 0.8) / textWidth(text))))
    ;(kind === 'star' ? star : person)(g, land ? g.w * 0.27 : g.w / 2, land ? g.h / 2 : g.h * 0.29, r)
    g.text(text, Math.round((land ? g.w * 0.73 : g.w / 2) - textWidth(text, scale) / 2), Math.round((land ? g.h / 2 : g.h * 0.74) - 3.5 * scale), scale)
  }
  const nameOf = (who: Arrival) => (g: Grid) => {
    const name = someone(who).toUpperCase()
    // Other alphabets are cut from a real typeface.
    if (/[^\x20-\x7e]/.test(name)) return words(g, someone(who))
    const { lines, scale } = nameLines(g, name, g.h - 16)
    const did = who.kind === 'star' ? 'STARRED' : 'JOINED', below = textWidth(`${did} US`) <= g.w - 2 ? `${did} US` : did
    const tall = lines.length * 9 * scale - 2 * scale, top = Math.round((g.h - (tall + 11)) / 2)
    lines.forEach((l, i) => middle(g, l, 0, g.w, top + i * 9 * scale, scale))
    middle(g, below, 0, g.w, top + tall + 4, 1)
  }

  let picture: (g: Grid) => void = numbers
  const panel: Panel = new Panel(el.querySelector('canvas')!, (w, h) => {
    const pitch = w > h ? Math.max(5, Math.min(h / 42, w / 78)) : Math.max(5, Math.min(w / 46, h / 62))
    return [Math.floor(w / pitch), Math.floor(h / pitch)]
  }, () => queueMicrotask(() => panel.show(picture, 0.6)))
  const turn = (to: (g: Grid) => void, sweep = 0.5, fromMiddle = false) => { scene = null; picture = to; panel.show(to, sweep, fromMiddle) }
  const label = () => put(el, '.goal', toGo('star', counts.star))
  label()
  const end = paint(el.querySelector('canvas')!, (_x, _w, _h, _t, dt) => {
    if (scene) {
      const before = Math.floor(time * 12)
      time += dt
      if (Math.floor(time * 12) !== before) { const now = scene; picture = g => now(g, time); panel.show(picture, 0.02) }
    }
    panel.step(dt, still)
    panel.paint()
  })

  return {
    arrive(who, next) {
      clock.stop()
      counts = { ...next }
      const n = counts[who.kind]
      let at = 0
      const then = (ms: number, run: () => void) => { if (at) clock.at(at, run); else run(); at += ms }
      if (who.goal) {
        then(650, () => turn(g => { g.data.fill(1) }, 0.45, true))
        then(3200, () => { turn(plus(who.kind, String(n)), 0.45, true); put(el, '.goal', goalText(who.kind, n)) })
      }
      then(1700, () => { turn(plus(who.kind, '+1'), 0.45, true); put(el, '.goal', `${someone(who)} ${did(who.kind)}`) })
      then(who.hold, () => turn(nameOf(who)))
      then(900, () => { turn(numbers, 0.6); label() })
      return at
    },
    show(next) { clock.stop(); counts = { ...next }; turn(numbers); label() },
    extra(n) {
      const list: [Scene, number][] = [[lapping, 5200], [saying('Say what your board should do'), 4200], [heartbeat, 5000], [twinkle, 5000], [saying('Star us, see your name here'), 4200], [rain, 4500]]
      const [play, ms] = list[n % list.length]
      time = 0
      scene = play
      clock.at(ms, () => turn(numbers, 0.6))
      return ms + 900
    },
    stop() { clock.stop(); end(); el.remove() },
  }
}
