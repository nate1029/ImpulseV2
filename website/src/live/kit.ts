// What the five designs of the live screen share: who arrives, how numbers
// roll, the star's shape, the scan codes.
import { VIEW, markSvg } from '../lib/mark'
import { reducedMotion } from '../lib/shell'
import { CODES } from './codes'

export type Kind = 'star' | 'user'
export type Counts = Record<Kind, number>
export interface Arrival {
  kind: Kind
  /** "@octocat", "Asha", or '' for someone who did not want a name shown. */
  name: string
  /** Did this one reach a round number? */
  goal: boolean
  /** How long the name stays large. */
  hold: number
}
export interface Theme {
  /** Someone came: show it, then the new numbers. Returns how long that takes. */
  arrive(who: Arrival, counts: Counts): number
  /** Just the numbers, as they are now. */
  show(counts: Counts): void
  /** One of the design's extras, for quiet moments. Returns how long it takes. */
  extra(n: number): number
  stop(): void
}
export type MakeTheme = (host: HTMLElement, counts: Counts) => Theme

export const still = reducedMotion()

const GOALS = [10, 25, 50, 100, 150, 200, 250, 350, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10_000]
export const isGoal = (n: number) => GOALS.includes(n) || (n > 10_000 && n % 5000 === 0)
export const nextGoal = (n: number) => GOALS.find(g => g > n) ?? (Math.floor(n / 5000) + 1) * 5000
export const lastGoal = (n: number) => (n >= 10_000 ? Math.floor(n / 5000) * 5000 : [...GOALS].reverse().find(g => g <= n) ?? 0)
const written = (n: number) => n.toLocaleString('en')
export const toGo = (kind: Kind, n: number) => `${written(nextGoal(n) - n)} to go until ${written(nextGoal(n))} ${kind === 'star' ? 'stars' : 'people'}`
export const goalText = (kind: Kind, n: number) => `${written(n)} ${kind === 'star' ? 'stars' : 'people'}!`
export const someone = (a: Arrival) => a.name || 'Someone new'
export const did = (kind: Kind) => (kind === 'star' ? 'just starred Impulse' : 'just joined Impulse')

/** Timers that end together, so a design can be stopped or interrupted at any moment. */
export class Clock {
  private ends = new Set<() => void>()
  at(ms: number, run: () => void) {
    const end = () => clearTimeout(timer)
    const timer = setTimeout(() => { this.ends.delete(end); run() }, ms)
    this.ends.add(end)
  }
  every(ms: number, run: () => void) { const timer = setInterval(run, ms); this.ends.add(() => clearInterval(timer)) }
  stop() { for (const end of this.ends) end(); this.ends.clear() }
}

/** Draws every frame at the canvas's own size until stopped. */
export function paint(canvas: HTMLCanvasElement, draw: (x: CanvasRenderingContext2D, w: number, h: number, t: number, dt: number) => void, sized?: (w: number, h: number) => void) {
  const x = canvas.getContext('2d')!
  let w = 0, h = 0, raf = 0, last = performance.now()
  const fit = () => {
    if (!canvas.clientWidth || !canvas.clientHeight) return
    const dpr = Math.min(devicePixelRatio || 1, 2)
    w = canvas.clientWidth; h = canvas.clientHeight
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
    x.setTransform(dpr, 0, 0, dpr, 0, 0)
    sized?.(w, h)
  }
  const watch = new ResizeObserver(fit)
  watch.observe(canvas)
  fit()
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (w) draw(x, w, h, now / 1000, dt)
  }
  raf = requestAnimationFrame(frame)
  return () => { cancelAnimationFrame(raf); watch.disconnect() }
}

/** A star's corners, the first one on top. */
export const starPoints = (cx: number, cy: number, r: number, inner = 0.46): [number, number][] => Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + i * Math.PI / 5
  const q = i % 2 ? r * inner : r
  return [cx + Math.cos(a) * q, cy + Math.sin(a) * q]
})
export function traceStar(x: CanvasRenderingContext2D, cx: number, cy: number, r: number, inner?: number) {
  x.beginPath()
  for (const [i, p] of starPoints(cx, cy, r, inner).entries()) if (i) x.lineTo(...p); else x.moveTo(...p)
  x.closePath()
}
export const STAR_PATH = `M${starPoints(50, 52, 50).map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}Z`

/** The same "random" number for the same seed, so a star keeps its place in the sky. */
export const steady = (seed: number) => { const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v) }

export const NAME = `<span class="live-name">${markSvg(46)}Impulse</span>`
export const MARK_VIEW = VIEW
export const code = (which: 'star' | 'join', words: string, className = '') => {
  const [n, d] = CODES[which]
  return `<div class="qr ${className}"><svg viewBox="-1 -1 ${n + 2} ${n + 2}" shape-rendering="crispEdges" role="img" aria-label="Scan code: ${words.replace('<br>', ' ')}"><path fill="#0c0c0d" d="${d}"/></svg><span>${words}</span></div>`
}

/** A number whose digits roll. */
export class Rolling {
  onChange: () => void = () => {}
  constructor(readonly el: HTMLElement, n: number) { el.className = 'num'; el.replaceChildren(); this.set(n) }
  private get strips() { return [...this.el.children].map(c => c.firstElementChild as HTMLElement) }
  get length() { return this.el.children.length }
  set(n: number) {
    const text = String(Math.max(0, n))
    this.el.setAttribute('aria-label', text)
    this.el.dataset.n = text
    while (this.length < text.length) {
      const digit = document.createElement('span')
      digit.innerHTML = `<b>${[...'01234567890'].map(d => `<i>${d}</i>`).join('')}</b>`
      this.el.prepend(digit)
    }
    while (this.length > text.length) this.el.firstElementChild!.remove()
    void this.el.offsetWidth
    this.strips.forEach((s, i) => { s.style.transform = `translateY(${-Number(text[i]) * 100 / 11}%)` })
    this.onChange()
  }
  /** Every digit runs once through all the others. */
  spin(ms = 1500) {
    this.strips.forEach((s, i) => {
      const at = Number(this.el.dataset.n![i])
      const to = (d: number) => `translateY(${-d * 100 / 11}%)`
      s.animate([{ transform: to(at), easing: 'ease-in' }, { transform: to(10), offset: Math.max(0.05, (10 - at) / 20), easing: 'linear' }, { transform: to(0), offset: Math.max(0.05, (10 - at) / 20) + 0.0001, easing: 'linear' }, { transform: to(10), offset: 0.7 }, { transform: to(0), offset: 0.7001, easing: 'ease-out' }, { transform: to(at) }], { duration: ms, delay: i * 110 })
    })
  }
  /** The digits jump, one after another. */
  hop() {
    ;[...this.el.children].forEach((d, i) => d.animate([{ transform: 'none' }, { transform: 'translateY(-16%) scale(1.03, 0.98)', easing: 'ease-in' }, { transform: 'translateY(3%) scale(1.02, 0.96)' }, { transform: 'none' }], { duration: 620, delay: i * 110, easing: 'cubic-bezier(.3,.7,.4,1)' }))
  }
}

export function element(className: string, html: string) {
  const el = document.createElement('div')
  el.className = className
  el.innerHTML = html
  return el
}
/** Text from people is always set as text. */
export const put = (root: ParentNode, sel: string, text: string) => { const el = root.querySelector(sel); if (el) el.textContent = text }
