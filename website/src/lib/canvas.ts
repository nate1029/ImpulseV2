// Small helpers for drawing on a page: find, animate while on screen, fit to size.
export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)!
export const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)]

/** Calls `draw(seconds, dt)` each frame while `el` is on screen; once only for reduced motion. */
export function animate(el: Element, draw: (t: number, dt: number) => void, fps = 60) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  let raf = 0
  let last = 0
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    if (now - last < 1000 / fps - 2) return
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    draw(now / 1000, dt)
  }
  new IntersectionObserver(([e]) => {
    cancelAnimationFrame(raf)
    raf = 0
    if (!e.isIntersecting) return
    if (still) draw(performance.now() / 1000, 0)
    else raf = requestAnimationFrame(frame)
  }, { rootMargin: '80px' }).observe(el)
  return still
}

/** Keeps a canvas at its CSS size in device pixels; `then(w, h, dpr)` runs on every change, in CSS px. */
export function fitCanvas(canvas: HTMLCanvasElement, then: (w: number, h: number, dpr: number) => void, max = 2) {
  const ctx = canvas.getContext('2d')!
  // Without its style file a canvas is as large as its last drawing, and would double each time.
  canvas.style.contain = 'size'
  new ResizeObserver(() => {
    const dpr = Math.min(devicePixelRatio || 1, max)
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    then(w, h, dpr)
  }).observe(canvas)
  return ctx
}
