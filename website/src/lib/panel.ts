// The chunky sign: large discs, 5 × 7 letters.
import { fitCanvas } from './canvas'
import { words as cutWords } from './flip'
import { Grid, textWidth, wrap } from './pixels'

const css = getComputedStyle(document.documentElement)
const [SUN, BACK, BED] = ['--sun', '--disc', '--coal'].map(name => css.getPropertyValue(name).trim())

/** A panel of discs. Each turns over on its axle when its target changes, a little after its neighbours. */
export class Panel {
  grid = new Grid(1, 1)
  onFlip: (n: number) => void = () => {}
  private turn = new Float32Array(1)
  private wait = new Float32Array(1)
  private ctx: CanvasRenderingContext2D
  private size: [number, number] = [0, 0]
  private pitch = 10
  private dirty = true

  constructor(readonly canvas: HTMLCanvasElement, private plan: (w: number, h: number) => [number, number], private redraw: () => void) {
    this.ctx = fitCanvas(canvas, (w, h) => {
      const [cols, rows] = this.plan(w, h)
      this.size = [w, h]
      this.pitch = Math.min(w / cols, h / rows)
      if (cols !== this.grid.w || rows !== this.grid.h) {
        this.grid = new Grid(cols, rows)
        this.turn = new Float32Array(cols * rows)
        this.wait = new Float32Array(cols * rows)
      }
      this.redraw()
      // Without motion, discs are simply already turned.
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.step(0, true)
      this.dirty = true
      this.paint()
    })
  }

  /** Send a new picture: discs flip in a sweep from the left, or from the middle outwards. */
  show(draw: (g: Grid) => void, sweep = 0.35, middle = false) {
    const before = this.grid.data.slice()
    this.grid.clear()
    draw(this.grid)
    const { w, h } = this.grid
    for (let i = 0; i < before.length; i++) {
      if (before[i] === this.grid.data[i]) continue
      const along = middle ? Math.hypot(i % w - w / 2, Math.floor(i / w) - h / 2) / Math.hypot(w / 2, h / 2) : (i % w) / w
      this.wait[i] = along * sweep + Math.random() * 0.07
    }
  }

  step(dt: number, instant = false) {
    let moving = 0
    for (let i = 0; i < this.turn.length; i++) {
      const goal = this.grid.data[i]
      if (this.turn[i] === goal) continue
      this.dirty = true
      if (instant) { this.turn[i] = goal; continue }
      if (this.wait[i] > 0) { this.wait[i] -= dt; if (this.wait[i] <= 0) moving++; continue }
      const d = goal - this.turn[i]
      this.turn[i] = Math.abs(d) < dt * 7 ? goal : this.turn[i] + Math.sign(d) * dt * 7
    }
    if (moving) this.onFlip(moving)
  }

  paint() {
    // A sign at rest costs nothing: phones stay cool and scroll smoothly.
    if (!this.dirty) return
    this.dirty = false
    const { ctx, grid, pitch, turn } = this
    const [w, h] = this.size
    ctx.fillStyle = BED
    ctx.fillRect(0, 0, w, h)
    const ox = (w - pitch * grid.w) / 2 + pitch / 2
    const oy = (h - pitch * grid.h) / 2 + pitch / 2
    const r = pitch * 0.44
    // Resting discs in two batches, the turning ones each on their own.
    for (const face of [0, 1]) {
      ctx.fillStyle = face ? SUN : BACK
      ctx.beginPath()
      for (let i = 0; i < turn.length; i++) {
        if (turn[i] !== face) continue
        const x = ox + (i % grid.w) * pitch
        const y = oy + Math.floor(i / grid.w) * pitch
        ctx.moveTo(x + r, y)
        ctx.arc(x, y, r, 0, 7)
      }
      ctx.fill()
    }
    for (let i = 0; i < turn.length; i++) {
      const a = turn[i]
      if (a === 0 || a === 1) continue
      const x = ox + (i % grid.w) * pitch
      const y = oy + Math.floor(i / grid.w) * pitch
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(-0.785)
      ctx.scale(1, Math.max(0.08, Math.abs(Math.cos(a * Math.PI))))
      ctx.fillStyle = a > 0.5 ? SUN : BACK
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, 7)
      ctx.fill()
      ctx.restore()
    }
  }
}

/** Words as large as they fit, in the middle. */
export function words(g: Grid, text: string) {
  // The pixel alphabet is Latin; anything else is cut from a real typeface.
  if (/[^\x20-\x7e]/.test(text)) return cutWords(g, text, 2, 1, g.w - 4, g.h - 2, { v: 1 })
  // The largest scale at which it all fits.
  let scale = Math.max(1, Math.floor(g.h / 9))
  let lines = wrap(text, g.w - 2, scale)
  while (scale > 1 && lines.length * 9 * scale - 2 * scale > g.h - 2) lines = wrap(text, g.w - 2, --scale)
  // Same number of lines, as even as they can be: no word left on its own.
  const longest = Math.max(...text.trim().split(/\s+/).map(w => textWidth(w, scale)))
  for (let w = g.w - 3; w >= longest; w--) { const even = wrap(text, w, scale); if (even.length > lines.length) break; lines = even }
  const top = Math.max(1, Math.round((g.h - (lines.length * 9 - 2) * scale) / 2))
  lines.forEach((l, i) => g.text(l, Math.round((g.w - textWidth(l, scale)) / 2), top + i * 9 * scale, scale))
}
