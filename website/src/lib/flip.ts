// A flip-dot sign: rows of discs, dark on one side and blue on the other. A
// picture is a grid of faces; every disc that has to change turns over on its
// axle. Colours come from the page's --dot-* tokens.

/** What a disc shows. */
export const DARK = 0, BLUE = 1, BRIGHT = 2, OK = 3, BAD = 4

// 5 × 7 capitals for the small lettering on a sign.
const FONT: Record<string, string> = {
  A: '0E11111F111111', B: '1E11111E11111E', C: '0E11101010110E', D: '1E11111111111E', E: '1F10101E10101F', F: '1F10101E101010', G: '0E11101711110F', H: '1111111F111111',
  I: '0E04040404040E', J: '0702020202120C', K: '11121418141211', L: '1010101010101F', M: '111B1515111111', N: '11111915131111', O: '0E11111111110E', P: '1E11111E101010',
  Q: '0E11111115120D', R: '1E11111E141211', S: '0F10100E01011E', T: '1F040404040404', U: '1111111111110E', V: '11111111110A04', W: '1111111515150A', X: '11110A040A1111',
  Y: '1111110A040404', Z: '1F01020408101F', 0: '0E11111111110E', 1: '040C040404040E', 2: '0E11010204081F', 3: '1F02040201110E', 4: '02060A121F0202', 5: '1F101E0101110E',
  6: '0608101E11110E', 7: '1F010204080808', 8: '0E11110E11110E', 9: '0E11110F01020C', '.': '00000000000C0C', '-': '0000001F000000', '+': '0004041F040400', '?': '0E110102040004',
}
/** Each letter as columns of bits, without its empty sides. */
const LETTERS: Record<string, number[]> = Object.fromEntries(Object.entries(FONT).map(([c, hex]) => {
  const rows = Array.from({ length: 7 }, (_, r) => parseInt(hex.slice(r * 2, r * 2 + 2), 16))
  const cols = Array.from({ length: 5 }, (_, x) => rows.reduce((n, row, y) => n | (row >> (4 - x) & 1) << y, 0))
  while (cols.length && !cols[0]) cols.shift()
  while (cols.length && !cols[cols.length - 1]) cols.pop()
  return [c, cols]
}))
const width = (c: string) => LETTERS[c]?.length ?? 2

/** One picture. Drawing happens in discs, from the top left of (ox, oy). */
export class Grid {
  data: Uint8Array
  ox = 0
  oy = 0
  constructor(readonly w: number, readonly h: number) { this.data = new Uint8Array(w * h) }

  set(x: number, y: number, v = BLUE) {
    x = Math.round(x + this.ox); y = Math.round(y + this.oy)
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.data[y * this.w + x] = v
  }
  rect(x: number, y: number, w: number, h: number, v = BLUE) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, v) }
  /** An outline with its corners left off. */
  frame(x: number, y: number, w: number, h: number, v = BLUE) {
    this.rect(x + 1, y, w - 2, 1, v); this.rect(x + 1, y + h - 1, w - 2, 1, v)
    this.rect(x, y + 1, 1, h - 2, v); this.rect(x + w - 1, y + 1, 1, h - 2, v)
  }
  ring(cx: number, cy: number, r: number, v = BLUE) { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const d = Math.hypot(x, y); if (d <= r + 0.3 && d > r - 0.8) this.set(cx + x, cy + y, v) } }
  /** The first `length` discs of a line through these corners. */
  wire(points: [number, number][], length: number, v = BLUE) {
    for (let i = 1; i < points.length && length > 0; i++) {
      const [ax, ay] = points[i - 1], [bx, by] = points[i]
      const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay))
      for (let k = 0; k <= n && k < length; k++) this.set(ax + (bx - ax) * k / n, ay + (by - ay) * k / n, v)
      length -= n
    }
  }
  /** Small capitals. Returns the x after the last one. */
  label(s: string, x: number, y: number, v = BLUE, scale = 1) {
    for (const c of s.toUpperCase()) {
      LETTERS[c]?.forEach((bits, i) => { for (let r = 0; r < 7; r++) if (bits >> r & 1) this.rect(x + i * scale, y + r * scale, scale, scale, v) })
      x += (width(c) + 1) * scale
    }
    return x
  }
  /** Anything a canvas can draw, one pixel per disc. */
  ink(v: number, draw: (ctx: CanvasRenderingContext2D) => void) {
    const { ctx } = plate
    if (ctx.canvas.width < this.w || ctx.canvas.height < this.h) { ctx.canvas.width = Math.max(this.w, ctx.canvas.width); ctx.canvas.height = Math.max(this.h, ctx.canvas.height) }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.w, this.h)
    ctx.translate(this.ox, this.oy)
    ctx.fillStyle = ctx.strokeStyle = '#000'
    draw(ctx)
    const px = ctx.getImageData(0, 0, this.w, this.h).data
    for (let i = 0; i < this.data.length; i++) if (px[i * 4 + 3] > 118) this.data[i] = v
  }
}
/** Where shapes are drawn before they are cut into discs. */
const plate = { ctx: document.createElement('canvas').getContext('2d', { willReadFrequently: true })! }

/* ── Large lettering: the page's own typeface, cut into discs ──────────── */

const FACE = (px: number) => `700 ${px}px "Schibsted Grotesk Variable", system-ui, sans-serif`
type Placed = [letter: string, x: number]
interface Setting { size: number; lines: Placed[][]; widths: number[] }

/** Latin letter by letter; words in joined scripts (and emoji) stay whole. */
const units = (line: string) => line.split(/( )/).flatMap(word => (/[^\u0000-\u024f\u2010-\u2026]/.test(word) ? [word] : [...word]))

/** Places letters by their ink, on whole discs: equal stems stay equal and gaps stay even. */
function place(ctx: CanvasRenderingContext2D, line: string, size: number): { letters: Placed[]; width: number } {
  const letters: Placed[] = []
  let ink = 0 // where the last letter's ink ended
  let gap = 0 // the space it wants after it
  for (const c of units(line)) {
    const m = ctx.measureText(c)
    // On small signs a space is hardly wider than the gap between letters: five discs at least.
    if (c === ' ') { gap += Math.max(5, m.width); continue }
    const left = -m.actualBoundingBoxLeft
    const at = letters.length ? ink + Math.max(1, Math.round(gap + left + size * 0.012)) : 0
    letters.push([c, at - left])
    const w = Math.max(1, Math.round(m.actualBoundingBoxRight - left))
    ink = at + w
    gap = m.width - m.actualBoundingBoxRight
  }
  return { letters, width: ink }
}

function breaks(words: string[], lines: number): string[][] {
  if (lines === 1) return [[words.join(' ')]]
  const all: string[][] = []
  for (let i = 1; i <= words.length - lines + 1; i++) for (const rest of breaks(words.slice(i), lines - 1)) all.push([words.slice(0, i).join(' '), ...rest])
  return all
}

const LEAD = 1.1
/** The largest setting that fits. `text` is one string to break anywhere, or the ways it may be broken. */
function fit(ctx: CanvasRenderingContext2D, text: string | string[], w: number, h: number, most: number): Setting {
  const words = typeof text === 'string' ? text.trim().split(/\s+/) : []
  const ways = typeof text !== 'string' ? text.map(t => t.split('\n')) : words.length > 9
    ? [greedy(ctx, words, w, Math.max(9, Math.sqrt(w * h / text.length) * 1.1))]
    : Array.from({ length: Math.min(5, words.length) }, (_, i) => breaks(words, i + 1)).flat()
  ctx.font = FACE(100)
  const best = ways.map(lines => {
    const widest = Math.max(...lines.map(l => ctx.measureText(l).width / 100))
    return { lines, size: Math.min(most, w / widest, h / (lines.length * LEAD)) }
  }).sort((a, b) => b.size - a.size)[0]
  for (let size = Math.floor(best.size); ; size--) {
    ctx.font = FACE(size)
    const set = best.lines.map(l => place(ctx, l, size))
    if (size <= 7 || Math.max(...set.map(l => l.width)) <= w) return { size, lines: set.map(l => l.letters), widths: set.map(l => l.width) }
  }
}
function greedy(ctx: CanvasRenderingContext2D, words: string[], w: number, size: number) {
  ctx.font = FACE(size)
  const lines = ['']
  for (const word of words) {
    const next = `${lines[lines.length - 1]} ${word}`.trim()
    if (ctx.measureText(next).width > w && lines[lines.length - 1]) lines.push(word); else lines[lines.length - 1] = next
  }
  return lines
}

/** A square dot with its corners taken off once it is large enough. */
function dot(ctx: CanvasRenderingContext2D, x: number, y: number, n: number) {
  ctx.fillRect(x, y, n, n)
  if (n > 3) for (const [i, j] of [[0, 0], [n - 1, 0], [0, n - 1], [n - 1, n - 1]]) ctx.clearRect(x + i, y + j, 1, 1)
}

const cut = new Map<string, number[]>()
/** Large words, set as big as they go in the box. Cut once, then remembered. */
export function words(g: Pick<Grid, 'w' | 'h' | 'data'>, text: string | string[], x: number, y: number, w: number, h: number, { v = BRIGHT, align = 0.5, most = 999 } = {}) {
  const key = [text, x, y, w, h, align, most, g.w, g.h].join('|')
  let discs = cut.get(key)
  if (!discs) {
    const { size, lines, widths } = fit(plate.ctx, text, w, h, most)
    const lead = Math.round(size * LEAD)
    // Centred by eye: from the first line's capitals to the last line's baseline.
    const cap = size * 0.71
    const top = y + (h - (lead * (lines.length - 1) + cap)) / 2 + cap
    const own = new Grid(g.w, g.h)
    own.ink(1, ctx => {
      ctx.font = FACE(size)
      const stem = Math.max(1, Math.round(size * 0.165))
      lines.forEach((letters, i) => {
        const from = Math.round(x + (w - widths[i]) * align)
        const base = Math.round(top + i * lead)
        for (const [c, at] of letters) {
          const left = from + at - ctx.measureText(c).actualBoundingBoxLeft
          // Small dots need whole discs, and the one on an i a clear gap under it.
          if (c === '.') dot(ctx, Math.round(left), base - stem, stem)
          else if (c === 'i') {
            const m = ctx.measureText('\u0131')
            const high = Math.round(m.actualBoundingBoxAscent)
            const gap = Math.max(1, Math.round(size * 0.075))
            ctx.fillText('\u0131', from + at, base)
            ctx.clearRect(Math.floor(left), base - high - gap, stem + 2, gap)
            dot(ctx, Math.round(left + (m.actualBoundingBoxRight + m.actualBoundingBoxLeft - stem) / 2), base - high - gap - stem, stem)
          } else ctx.fillText(c, from + at, base)
        }
      })
    })
    discs = []
    for (let i = 0; i < own.data.length; i++) if (own.data[i]) discs.push(i)
    if (cut.size > 24) cut.clear()
    cut.set(key, discs)
  }
  for (const i of discs) g.data[i] = v
}

/* ── The sign itself ───────────────────────────────────────────────────── */

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const TURN = 6.2 // half turns a second
interface Options {
  /** Columns and rows for a size in CSS pixels. */
  plan(w: number, h: number): [number, number]
  /** Draws the picture for `t` seconds after it began. */
  draw(g: Grid, t: number): void
  /** Pictures a second while something in them moves; 0 for a picture that stays. */
  rate?: number
  /** Discs turn under the pointer. */
  brush?: number
}

export class FlipSign {
  t = 0
  rate: number
  grid = new Grid(1, 1)
  private face = new Uint8Array(1)
  private next = new Uint8Array(1)
  private turn = new Float32Array(1)
  private wait = new Float32Array(1)
  private held = new Float32Array(1)
  private rings: { x: number; y: number; r: number }[] = []
  private ctx: CanvasRenderingContext2D
  private bed = document.createElement('canvas')
  private paints: (string | CanvasGradient)[] = []
  private hole = ''
  private w = 0
  private h = 0
  private dpr = 1
  private pitch = 10
  private raf = 0
  private last = 0
  private drawn = -1
  private dirty = true
  private at: [number, number] | null = null

  constructor(readonly canvas: HTMLCanvasElement, private o: Options) {
    this.ctx = canvas.getContext('2d')!
    this.rate = o.rate ?? 0
    new ResizeObserver(() => this.size()).observe(canvas)
    new IntersectionObserver(([e]) => {
      cancelAnimationFrame(this.raf)
      this.raf = 0
      if (e.isIntersecting) this.raf = requestAnimationFrame(this.frame)
    }, { rootMargin: '60px' }).observe(canvas)
    if (o.brush && matchMedia('(hover: hover)').matches && !still()) {
      canvas.addEventListener('pointermove', e => this.brush(...this.cell(e)))
      canvas.addEventListener('pointerleave', () => { this.at = null })
      canvas.addEventListener('pointerdown', e => { const [x, y] = this.cell(e); this.ripple(x, y) })
    }
  }

  private cell(e: PointerEvent): [number, number] {
    return [(e.offsetX - (this.w - this.pitch * this.grid.w) / 2) / this.pitch - 0.5, (e.offsetY - (this.h - this.pitch * this.grid.h) / 2) / this.pitch - 0.5]
  }

  private size() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    this.w = w; this.h = h
    this.dpr = Math.min(devicePixelRatio || 1, 2)
    this.canvas.width = Math.round(w * this.dpr)
    this.canvas.height = Math.round(h * this.dpr)
    const [cols, rows] = this.o.plan(w, h).map(n => Math.max(1, Math.floor(n + 1e-6)))
    this.pitch = Math.min(w / cols, h / rows)
    if (cols !== this.grid.w || rows !== this.grid.h) {
      const n = cols * rows
      this.grid = new Grid(cols, rows)
      this.face = new Uint8Array(n); this.next = new Uint8Array(n)
      this.turn = new Float32Array(n); this.wait = new Float32Array(n); this.held = new Float32Array(n)
    }
    this.colors()
    this.show(0.4)
    // Paint now: a canvas that has just been resized is empty.
    this.paint()
  }

  private colors() {
    if (!this.w) return
    const css = getComputedStyle(this.canvas)
    const get = (name: string) => css.getPropertyValue(`--dot-${name}`).trim()
    const light = this.ctx.createLinearGradient(0, 0, this.w * 0.35, this.h)
    light.addColorStop(0, get('blue-lit')); light.addColorStop(1, get('blue'))
    this.paints = [get('dark'), light, get('bright'), get('ok'), get('bad')]
    // The resting dark side is painted once and reused.
    this.bed.width = this.canvas.width; this.bed.height = this.canvas.height
    const b = this.bed.getContext('2d')!
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    b.fillStyle = this.hole = get('bed')
    b.fillRect(0, 0, this.w, this.h)
    b.fillStyle = this.paints[0]
    b.beginPath()
    for (let i = 0; i < this.face.length; i++) this.disc(b, i)
    b.fill()
  }

  private xy(i: number): [number, number] {
    const { pitch, grid } = this
    return [(this.w - pitch * grid.w) / 2 + ((i % grid.w) + 0.5) * pitch, (this.h - pitch * grid.h) / 2 + (Math.floor(i / grid.w) + 0.5) * pitch]
  }
  private disc(c: CanvasRenderingContext2D, i: number) {
    const [x, y] = this.xy(i), r = this.pitch * 0.43
    c.moveTo(x + r, y)
    c.arc(x, y, r, 0, 6.2832)
  }

  /** Draws the picture again; the discs that differ start to turn, left to right over `sweep` seconds. */
  show(sweep = 0) {
    const g = this.grid
    const before = sweep ? g.data.slice() : null
    g.data.fill(0); g.ox = g.oy = 0
    this.o.draw(g, this.t)
    if (before) for (let i = 0; i < before.length; i++) if (before[i] !== g.data[i]) this.wait[i] = (i % g.w) / g.w * sweep + Math.random() * 0.09
    if (still()) { this.face.set(g.data); this.turn.fill(0); this.wait.fill(0); this.dirty = true }
  }
  /** A new picture from its beginning. */
  begin(sweep = 0.5) { this.t = 0; this.drawn = -1; this.show(sweep) }

  private brush(x: number, y: number) {
    const R = this.o.brush!
    const [px, py] = this.at ?? [x, y]
    const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py)))
    for (let k = 0; k <= n; k++) {
      const cx = px + (x - px) * k / n, cy = py + (y - py) * k / n
      for (let j = Math.ceil(cy - R); j <= cy + R; j++) for (let i = Math.ceil(cx - R); i <= cx + R; i++) {
        if (i < 0 || j < 0 || i >= this.grid.w || j >= this.grid.h || Math.hypot(i - cx, j - cy) > R) continue
        this.held[j * this.grid.w + i] = 0.45
      }
    }
    this.at = [x, y]
  }
  /** A ring of turning discs that spreads from a point. */
  ripple(x = this.grid.w / 2, y = this.grid.h / 2) { if (!still()) this.rings.push({ x, y, r: 0 }) }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame)
    const dt = Math.min(0.05, (now - this.last) / 1000)
    this.last = now
    if (!still()) {
      this.t += dt
      this.onTick(dt)
      const n = Math.floor(this.t * this.rate)
      if (this.rate && n !== this.drawn) { this.drawn = n; this.show() }
    }
    this.step(dt)
    if (this.dirty) this.paint()
  }
  onTick: (dt: number) => void = () => {}

  private step(dt: number) {
    const { face, next, turn, wait, held, grid } = this
    for (const ring of this.rings) {
      const from = ring.r
      ring.r += dt * Math.max(26, grid.w * 0.42)
      const r = Math.ceil(ring.r)
      for (let j = Math.max(0, Math.floor(ring.y - r)); j < Math.min(grid.h, ring.y + r + 1); j++) for (let i = Math.max(0, Math.floor(ring.x - r)); i < Math.min(grid.w, ring.x + r + 1); i++) {
        const d = Math.hypot(i - ring.x, j - ring.y)
        if (d >= from && d < ring.r) held[j * grid.w + i] = 0.14
      }
    }
    this.rings = this.rings.filter(r => r.r < grid.w * 0.62)
    for (let i = 0; i < face.length; i++) {
      if (turn[i] > 0) {
        turn[i] += dt * TURN
        if (turn[i] >= 1) { turn[i] = 0; face[i] = next[i] }
        this.dirty = true
      }
      let want = grid.data[i]
      if (held[i] > 0) { held[i] -= dt; want = want ? DARK : BLUE }
      if (turn[i] || want === face[i]) continue
      if (wait[i] > 0) { wait[i] -= dt; continue }
      next[i] = want
      turn[i] = 0.001
      this.dirty = true
    }
  }

  private paint() {
    const { ctx, face, next, turn, paints } = this
    this.dirty = false
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(this.bed, 0, 0)
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    for (let v = 1; v < paints.length; v++) {
      ctx.fillStyle = paints[v]
      ctx.beginPath()
      for (let i = 0; i < face.length; i++) if (face[i] === v && !turn[i]) this.disc(ctx, i)
      ctx.fill()
    }
    const p = this.pitch, r = p * 0.43
    for (let i = 0; i < turn.length; i++) {
      if (!turn[i]) continue
      const [x, y] = this.xy(i)
      const edge = Math.max(0.1, Math.abs(Math.cos(turn[i] * Math.PI)))
      // The hole behind the disc while it turns, then the disc on its axle.
      ctx.fillStyle = this.hole
      ctx.fillRect(x - p / 2, y - p / 2, p, p)
      ctx.fillStyle = paints[turn[i] < 0.5 ? face[i] : next[i]]
      ctx.beginPath()
      ctx.ellipse(x, y, r, r * edge, -0.785, 0, 6.2832)
      ctx.fill()
    }
  }
}
