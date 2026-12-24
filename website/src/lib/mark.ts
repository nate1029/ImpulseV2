// The Impulse mark: one line that comes up the right side, runs a full loop
// and returns to the dot. Measured from the owner's artwork (1024 × 1024).
// This file is the only place its shape is written down: the page, its
// animation and the signs all read it from here.

export const VIEW = '166 166 692 692'
const C = 512, R = 314.7
/** Where the dot rests, its radius, and how far the line stays clear of its centre. */
const DOT = { x: 753, y: 302.3, r: 56 }
const CLEAR = 107

type Point = [number, number]
const polar = (deg: number): Point => [C + R * Math.cos(deg * Math.PI / 180), C + R * Math.sin(deg * Math.PI / 180)]
/** The dot's angle on the circle. */
const AT = -41.03
const START = polar(AT)
const P = (p: Point) => p.map(v => v.toFixed(1)).join(' ')

/** The loop: from the dot over the top, down the left, and back up to the dot. */
const LOOP = `M${P(START)}A${R} ${R} 0 0 0 ${P(polar(180))}C197.3 610 239.5 689.2 320.3 689.2C456.8 689.2 617.7 524.2 696.4 394.8L${P(START)}`
/** The tail: from the bottom up the right side to the dot. */
const TAIL = `M${P(polar(90))}A${R} ${R} 0 0 0 ${P(START)}`

/* ── The loop as points, evenly spaced: [x, y] at any distance along it ── */

const cubic = (a: Point, b: Point, c: Point, d: Point, t: number): Point =>
  [0, 1].map(i => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i]) as Point
const raw: Point[] = []
for (let i = 0; i <= 80; i++) raw.push(polar(AT - (180 + AT) * i / 80))
for (let i = 1; i <= 40; i++) raw.push(cubic([197.3, 512], [197.3, 610], [239.5, 689.2], [320.3, 689.2], i / 40))
for (let i = 1; i <= 60; i++) raw.push(cubic([320.3, 689.2], [456.8, 689.2], [617.7, 524.2], [696.4, 394.8], i / 60))
raw.push(START)
const lengths = [0]
for (let i = 1; i < raw.length; i++) lengths.push(lengths[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]))
const LENGTH = lengths[lengths.length - 1]
const TAIL_LENGTH = R * (90 - AT) * Math.PI / 180

function along(s: number): Point {
  let i = 1
  while (i < lengths.length - 1 && lengths[i] < s) i++
  const t = (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1])
  // The resting dot sits a few units outside the circle, as in the artwork.
  const rest = Math.max(0, 1 - Math.min(s, LENGTH - s) / 80)
  return [0, 1].map(k => raw[i - 1][k] + (raw[i][k] - raw[i - 1][k]) * t + ([DOT.x, DOT.y][k] - START[k]) * rest) as Point
}

/** The dot after `turn` (0 to 1) of a lap: the circle has radius about 1, y up. */
export function dotAt(turn: number): Point {
  const [x, y] = along(turn * LENGTH)
  return [(x - C) / 330, (C - y) / 330]
}

/* ── On the page ─────────────────────────────────────────────────────── */

/** Dashes that draw the line with the gap around the dot, `s` along its lap. */
function dashes(s: number) {
  const fromHome = Math.min(s, LENGTH - s)
  const gap = Math.max(0, CLEAR - fromHome)
  return {
    loop: `${(LENGTH - 2 * CLEAR).toFixed(1)} ${2 * CLEAR}`,
    shift: (-(s + CLEAR)).toFixed(1),
    tail: `${(TAIL_LENGTH - gap).toFixed(1)} 9999`,
  }
}

/** `weight` is the line's thickness in the artwork's units: 32.6 as drawn, heavier when small. */
export function markSvg(weight = 46): string {
  const d = dashes(0)
  return `<svg class="mark" viewBox="${VIEW}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="${weight}" stroke-linecap="round" stroke-linejoin="round"><path class="mark-tail" d="${TAIL}" stroke-dasharray="${d.tail}"/><path class="mark-loop" d="${LOOP}" stroke-dasharray="${d.loop}" stroke-dashoffset="${d.shift}"/></g><circle class="mark-dot" cx="${DOT.x}" cy="${DOT.y}" r="${DOT.r}" fill="currentColor"/></svg>`
}

function pose(svg: SVGElement, s: number) {
  const d = dashes(s)
  const [x, y] = along(s)
  svg.querySelector('.mark-tail')!.setAttribute('stroke-dasharray', d.tail)
  svg.querySelector('.mark-loop')!.setAttribute('stroke-dashoffset', d.shift)
  const dot = svg.querySelector('.mark-dot')!
  dot.setAttribute('cx', x.toFixed(1))
  dot.setAttribute('cy', y.toFixed(1))
}

/** The mark on a canvas, `size` high with its top left at (x, y), the dot `turn` (0 to 1) of the way round. */
export function drawMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, turn = 0, weight = 46) {
  const s = turn * LENGTH
  const [vx, vy, vw] = VIEW.split(' ').map(Number)
  const [dx, dy] = along(s)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(size / vw, size / vw)
  ctx.translate(-vx, -vy)
  ctx.lineWidth = weight
  ctx.lineCap = ctx.lineJoin = 'round'
  const d = dashes(s)
  ctx.setLineDash(d.tail.split(' ').map(Number))
  ctx.stroke(new Path2D(TAIL))
  ctx.setLineDash(d.loop.split(' ').map(Number))
  ctx.lineDashOffset = Number(d.shift)
  ctx.stroke(new Path2D(LOOP))
  ctx.beginPath()
  ctx.arc(dx, dy, DOT.r * 1.1, 0, 7)
  ctx.fill()
  ctx.restore()
}

const running = new WeakMap<SVGElement, { again: boolean }>()
export const easeLap = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * The dot travels the loop once and comes to rest. With `keep`, it goes round
 * until the returned function is called, and always finishes the lap it is on.
 */
export function lap(svg: SVGElement, { ms = 1500, keep = false } = {}): () => void {
  const now = running.get(svg)
  if (now) { now.again ||= keep; return () => { now.again = false } }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
  const state = { again: keep }
  running.set(svg, state)
  let from = performance.now()
  const frame = (t: number) => {
    const k = (t - from) / ms
    if (k < 1) pose(svg, easeLap(Math.max(0, k)) * LENGTH)
    else if (state.again && svg.isConnected) { from = t; pose(svg, 0) }
    else { pose(svg, 0); running.delete(svg); return }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  return () => { state.again = false }
}

/** Fills every [data-mark]; the one in the header makes a lap on arrival and when pointed at. */
export function wireMarks() {
  for (const host of document.querySelectorAll<HTMLElement>('[data-mark]')) {
    if (!host.firstElementChild) host.innerHTML = markSvg(Number(host.dataset.mark) || undefined)
  }
  const brand = document.querySelector('.brand')
  const svg = brand?.querySelector<SVGElement>('.mark')
  if (!brand || !svg) return
  brand.addEventListener('pointerenter', () => lap(svg))
  setTimeout(() => lap(svg, { ms: 1800 }), 500)
}
