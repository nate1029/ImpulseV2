// 3. The loop: the mark in space. People are the dots that travel its line,
// stars are the stars in its sky, and the newest ones carry their names.
import { dotAt } from '../lib/mark'
import { Clock, NAME, Rolling, code, did, element, goalText, paint, put, someone, steady, still, toGo, traceStar, type Arrival, type Counts, type Kind, type MakeTheme } from './kit'

const TAIL = new Path2D('M512 826.7A314.7 314.7 0 0 0 805 397.2')
const LOOP = new Path2D('M667 238.2A314.7 314.7 0 0 0 197.3 512C197.3 610 239.5 689.2 320.3 689.2C456.8 689.2 617.7 524.2 696.4 394.8')
/** The line of the loop around its centre, in the artwork's units, y down. */
const LINE = Array.from({ length: 600 }, (_, i) => { const [x, y] = dotAt(i / 600); return [x * 330, -y * 330] as const })
const HOME = LINE[0]
const along = (u: number) => {
  const at = ((u % 1) + 1) % 1 * LINE.length, i = Math.floor(at), f = at - i
  const a = LINE[i], b = LINE[(i + 1) % LINE.length]
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] as const
}
interface Flying { kind: Kind; t: number; landed: number; land: () => void; bend: number; from: [number, number]; pos: [number, number] }
interface Comet { x: number; y: number; vx: number; vy: number; wait: number; life: number }

export const loop: MakeTheme = (host, start) => {
  const el = element('scene s-loop', `<canvas aria-hidden="true"></canvas><header>${NAME}</header><div class="codes">${code('star', 'Star us, and light<br>a star up here')}${code('join', 'Join the loop')}</div><div class="say"><b></b><small></small></div><div class="side left"><span></span><h2>stars on GitHub</h2><p class="goal"></p></div><div class="side right"><span></span><h2>people on the loop</h2><p class="goal"></p></div>`)
  host.append(el)
  const clock = new Clock()
  const numbers: Record<Kind, Rolling> = { star: new Rolling(el.querySelector('.left span')!, start.star), user: new Rolling(el.querySelector('.right span')!, start.user) }
  let counts: Counts = { ...start }
  const label = () => { put(el, '.left .goal', toGo('star', counts.star)); put(el, '.right .goal', toGo('user', counts.user)) }
  label()

  let scale = 1, cx = 0, cy = 0, travel = 0, race = 0, web = 0
  let flying: Flying[] = []
  let waves: { u: number; left: number }[] = []
  let comets: Comet[] = []
  /** The newest stars with a name: index in the sky, name, how long it still shows. */
  let named: { i: number; name: string; left: number }[] = []
  const place = (w: number, h: number) => { const land = w > h; scale = Math.min(w * (land ? 0.62 : 0.86), h * (land ? 0.74 : 0.44)) / 760; cx = w / 2; cy = h * (land ? 0.44 : 0.32) }
  const spot = (i: number, w: number, h: number): [number, number] => [(0.03 + steady(i + 1) * 0.94) * w, (0.02 + steady(i + 77) ** 1.1 * (w > h ? 0.68 : 0.5)) * h]
  const dust = Array.from({ length: 140 }, (_, i) => [steady(i + 500), steady(i + 900), steady(i + 40)])

  const end = paint(el.querySelector('canvas')!, (x, w, h, t, dt) => {
    x.fillStyle = '#070a10'; x.fillRect(0, 0, w, h)
    const glow = x.createRadialGradient(cx, cy, 0, cx, cy, scale * 620)
    glow.addColorStop(0, '#16315a'); glow.addColorStop(0.55, '#0b1527'); glow.addColorStop(1, '#070a1000')
    x.fillStyle = glow; x.fillRect(0, 0, w, h)
    x.fillStyle = '#5f7da6'
    for (const [a, b, c] of dust) { x.globalAlpha = 0.12 + c * 0.25; x.fillRect(a * w, b * h, 1.4, 1.4) }
    x.globalAlpha = 1

    /* The sky: one star for each star, up to what fits. */
    const unit = Math.max(1, Math.min(w, h) / 760)
    const stars = Math.min(320, counts.star - flying.filter(f => f.kind === 'star' && !f.landed).length)
    if (web > 0) {
      // Each star reaches for its nearest neighbours: small constellations, from left to right, that fade again.
      web = Math.max(0, web - dt / 6)
      const front = (1 - web) * 1.9 * w, fade = Math.min(1, web * 4), far = Math.min(w, h) * 0.17
      const dots = Array.from({ length: Math.min(130, stars) }, (_, i) => spot(i, w, h))
      x.strokeStyle = '#96c6f6'; x.lineWidth = 1.3 * unit; x.globalAlpha = 0.6 * fade
      x.beginPath()
      for (const p of dots) {
        const reach = Math.max(0, Math.min(1, (front - p[0]) / (w * 0.22)))
        if (!reach) continue
        const near = dots.map(q => [q, Math.hypot(q[0] - p[0], q[1] - p[1])] as const).filter(([, d]) => d > 1 && d < far).sort((a, b) => a[1] - b[1]).slice(0, 2)
        for (const [q] of near) { x.moveTo(...p); x.lineTo(p[0] + (q[0] - p[0]) * reach, p[1] + (q[1] - p[1]) * reach) }
      }
      x.stroke(); x.globalAlpha = 1
    }
    for (let i = 0; i < stars; i++) {
      const [a, b] = spot(i, w, h), light = still ? 0.8 : 0.55 + 0.45 * Math.sin(t * (0.6 + steady(i) * 1.6) + i)
      x.globalAlpha = 0.3 + 0.7 * light
      x.fillStyle = i % 5 ? '#96c6f6' : '#fff'
      traceStar(x, a, b, (1.7 + steady(i + 9) * 2.8) * unit * 1.5, 0.42); x.fill()
    }
    comets = comets.filter((c) => {
      if ((c.wait -= dt) > 0) return true
      c.x += c.vx * dt; c.y += c.vy * dt; c.life -= dt
      const tail = x.createLinearGradient(c.x, c.y, c.x - c.vx * 0.28, c.y - c.vy * 0.28)
      tail.addColorStop(0, '#fff'); tail.addColorStop(1, '#96c6f600')
      x.strokeStyle = tail; x.lineWidth = 2.6 * unit; x.lineCap = 'round'; x.globalAlpha = Math.max(0, Math.min(1, c.life * 2))
      x.beginPath(); x.moveTo(c.x, c.y); x.lineTo(c.x - c.vx * 0.28, c.y - c.vy * 0.28); x.stroke(); x.globalAlpha = 1
      return c.life > 0
    })

    /* The mark, with a dot on its line for everyone. */
    race = Math.max(0, race - dt)
    if (!still) travel += dt * (0.012 + 0.22 * Math.sin(Math.min(1, race / 4) * Math.PI))
    x.save(); x.translate(cx, cy); x.scale(scale, scale)
    x.save(); x.translate(-512, -512); x.lineCap = x.lineJoin = 'round'; x.lineWidth = 30; x.strokeStyle = '#407ccc'
    x.globalAlpha = 0.95; x.stroke(TAIL); x.globalAlpha = 0.4; x.stroke(LOOP); x.restore()
    x.globalAlpha = 1
    const people = Math.min(260, counts.user - flying.filter(f => f.kind === 'user' && !f.landed).length)
    for (let i = 0; i < people; i++) {
      const u = 0.052 + (((i / Math.max(people, 24) + travel) % 1 + 1) % 1) * 0.896, [a, b] = along(u)
      let lit = 0
      for (const q of waves) { let d = Math.abs(((u - q.u) % 1 + 1) % 1); d = Math.min(d, 1 - d); lit = Math.max(lit, (1 - d / 0.07) * Math.min(1, q.left * 1.4)) }
      const off = (steady(i) - 0.5) * 16
      x.fillStyle = lit > 0.1 ? '#fff' : i % 3 ? '#96c6f6' : '#d9ebfd'
      x.beginPath(); x.arc(a + off, b + off * 0.6, 5.4 + steady(i + 3) * 3 + lit * 12, 0, 7); x.fill()
    }
    x.fillStyle = '#fff'
    x.beginPath(); x.arc(HOME[0], HOME[1], 56 + (still ? 0 : Math.sin(t * 2) * 2.5) + waves.reduce((s, q) => Math.max(s, Math.min(1, q.left * 1.4) * 14), 0), 0, 7); x.fill()
    x.restore()
    waves = waves.filter(q => { q.u += dt * 0.42; q.left -= dt / 2.6; return q.left > 0 })

    /* The newest names, beside their stars. */
    x.textBaseline = 'middle'
    named = named.filter(n => (n.left -= dt) > 0)
    for (const n of named) {
      const [a, b] = spot(n.i, w, h)
      x.globalAlpha = Math.min(1, n.left)
      x.fillStyle = '#fff'; traceStar(x, a, b, 8 * unit, 0.42); x.fill()
      x.font = `650 ${15 * unit}px 'Schibsted Grotesk Variable', system-ui, sans-serif`
      const right = a < w * 0.7
      x.textAlign = right ? 'left' : 'right'
      // A dark edge keeps it readable over the line.
      x.strokeStyle = '#0a1220'; x.lineWidth = 5 * unit; x.lineJoin = 'round'
      x.strokeText(n.name, a + (right ? 14 : -14) * unit, b)
      x.fillText(n.name, a + (right ? 14 : -14) * unit, b)
    }
    x.globalAlpha = 1

    /* Whoever is on the way. */
    flying = flying.filter((f) => {
      f.t = Math.min(1, f.t + dt / 1.25)
      const eased = 1 - (1 - f.t) ** 3
      const to: [number, number] = f.kind === 'star' ? spot(Math.min(319, counts.star - 1), w, h) : [cx + HOME[0] * scale, cy + HOME[1] * scale]
      const from = [f.from[0] * w, f.from[1] * h], mid = [(from[0] + to[0]) / 2 + f.bend * w * 0.2, (from[1] + to[1]) / 2 - h * 0.22]
      const at = (v: number): [number, number] => [0, 1].map(k => (1 - v) ** 2 * from[k] + 2 * (1 - v) * v * mid[k] + v * v * to[k]) as [number, number]
      if (!f.landed) for (let i = 16; i >= 0; i--) {
        const p = at(Math.max(0, eased - i * 0.013)), r = (f.kind === 'star' ? 15 : 11) * (1 - i / 19) * unit
        x.globalAlpha = (1 - i / 17) * 0.9; x.fillStyle = i ? '#96c6f6' : '#fff'
        if (f.kind === 'star' && !i) traceStar(x, p[0], p[1], r * 1.5); else { x.beginPath(); x.arc(p[0], p[1], r * 0.6, 0, 7) }
        x.fill()
      }
      if (f.t >= 1 && !f.landed) { f.landed = 0.001; f.pos = to; f.land() }
      if (f.landed) {
        f.landed += dt
        x.globalAlpha = Math.max(0, 1 - f.landed / 0.8); x.strokeStyle = '#fff'; x.lineWidth = 2.5
        x.beginPath(); x.arc(f.pos[0], f.pos[1], f.landed * 230 * unit, 0, 7); x.stroke()
      }
      x.globalAlpha = 1
      return !f.landed || f.landed < 0.8
    })
  }, place)

  const say = (big: string, small: string, ms: number) => {
    put(el, '.say b', big); put(el, '.say small', small)
    const box = el.querySelector<HTMLElement>('.say')!
    // Long names get smaller letters, never a second line.
    box.style.setProperty('--fit', String(Math.min(1, 13 / Math.max(1, big.length))))
    box.getAnimations().forEach(a => a.cancel())
    box.animate([{ opacity: 0, translate: '0 40%' }, { opacity: 1, translate: '0 0', offset: Math.min(0.3, 350 / ms) }, { opacity: 1, translate: '0 0', offset: 1 - Math.min(0.3, 400 / ms) }, { opacity: 0, translate: '0 -30%' }], { duration: ms, easing: 'ease-out' })
  }
  const land = (who: Arrival) => () => {
    numbers[who.kind].set(counts[who.kind]); label()
    if (who.kind === 'user') waves.push({ u: 0, left: 1 })
    else if (who.name) named = [...named.slice(-2), { i: Math.min(319, counts.star - 1), name: who.name, left: Math.max(90, who.hold / 1000) }]
    if (who.goal) { say(goalText(who.kind, counts[who.kind]), 'Thank you, everyone', 3400); clock.at(3400, () => say(someone(who), did(who.kind), who.hold)) } else say(someone(who), did(who.kind), who.hold)
  }

  return {
    arrive(who, next) {
      clock.stop()
      counts = { ...next }
      const extraTime = who.goal ? 3400 : 0
      if (still) { land(who)(); return who.hold + extraTime }
      flying.push({ kind: who.kind, t: 0, landed: 0, land: land(who), pos: [0, 0], bend: who.kind === 'star' ? 0.6 : -0.4, from: who.kind === 'star' ? [0.5, 1.05] : [-0.03, 0.75] })
      if (who.goal) for (let i = 0; i < 14; i++) clock.at(1250 + i * 90, () => waves.push({ u: i / 14, left: 1.4 }))
      return 1250 + who.hold + extraTime + 300
    },
    show(next) { clock.stop(); flying = []; counts = { ...next }; numbers.star.set(counts.star); numbers.user.set(counts.user); label() },
    extra(n) {
      const extras = [
        () => { for (let i = 0; i < 11; i++) comets.push({ x: el.clientWidth * (0.2 + Math.random() * 0.95), y: -30, vx: -el.clientWidth * (0.28 + Math.random() * 0.16), vy: el.clientHeight * (0.34 + Math.random() * 0.14), wait: i * 0.42 + Math.random() * 0.3, life: 1.9 }); return 6500 },
        () => { race = 4; return 4200 },
        () => { web = 1; return 6000 },
        () => { for (let i = 0; i < 4; i++) clock.at(i * 520, () => waves.push({ u: i / 4, left: 1.5 })); return 4800 },
      ]
      return extras[n % extras.length]()
    },
    stop() { clock.stop(); end(); el.remove() },
  }
}
