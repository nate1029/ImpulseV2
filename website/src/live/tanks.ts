// 5. The tanks: every star and every person drops in and stays on the pile.
import { drawMark } from '../lib/mark'
import { Clock, NAME, Rolling, code, did, element, goalText, paint, put, someone, still, toGo, traceStar, type Arrival, type Counts, type Kind, type MakeTheme } from './kit'

interface Piece { x: number; y: number; px: number; py: number; vx: number; vy: number; r: number; a: number; spin: number; fresh: number; ball?: boolean; tag?: { text: string; left: number } }
interface Tank { kind: Kind; x: number; top: number; w: number; floor: number; pieces: Piece[] }
/** More than this many are not drawn: the pile would reach the numbers. */
const FULL = 170

export const tanks: MakeTheme = (host, start) => {
  const el = element('scene s-tanks', `<canvas aria-hidden="true"></canvas>${(['Stars on GitHub', 'People on Impulse']).map(t => `<div class="tank"><h2>${t}</h2><span></span><p class="goal"></p></div>`).join('')}${code('star', 'Star us')}${code('join', 'Join')}<header>${NAME}</header>`)
  host.append(el)
  const clock = new Clock()
  const words = [...el.querySelectorAll<HTMLElement>('.tank')], scans = [...el.querySelectorAll<HTMLElement>('.qr')]
  const KINDS: Kind[] = ['star', 'user']
  let counts: Counts = { ...start }
  const numbers = words.map((w, i) => new Rolling(w.querySelector('span')!, counts[KINDS[i]]))
  const label = () => words.forEach((w, i) => put(w, '.goal', toGo(KINDS[i], counts[KINDS[i]])))
  label()
  let tank: Tank[] = []
  let R = 10, W = 0, H = 0, wide = true
  let lean = 0, leanLeft = 0

  const drop = (t: Tank, big = false, settled = false): Piece => {
    const height = t.floor - t.top
    const p: Piece = { x: t.x + t.w * (0.2 + Math.random() * 0.6), y: settled ? t.floor - Math.random() * height * 0.9 : t.top - R * 2.2, px: 0, py: 0, vx: (Math.random() - 0.5) * 60, vy: settled ? 0 : 200, r: R * (big ? 2.1 : 0.86 + Math.random() * 0.28), a: Math.random() * 6.3, spin: (Math.random() - 0.5) * 3, fresh: settled ? 0 : 1 }
    t.pieces.push(p)
    if (t.pieces.length > FULL + 60) t.pieces.splice(0, t.pieces.length - FULL - 60)
    return p
  }
  const step = (dt: number) => {
    if (leanLeft > 0) { leanLeft -= dt; lean = Math.sin((4.5 - leanLeft) * 2.8) * 460 * Math.min(1, leanLeft) } else lean = 0
    for (const t of tank) {
      for (const p of t.pieces) { p.vy += 1500 * dt; p.vx = p.vx * 0.995 + lean * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.spin * dt; p.px = p.x; p.py = p.y }
      // Neighbours are looked up in a grid; three passes push touching pieces apart.
      const cell = R * 2.3, grid = new Map<number, Piece[]>(), key = (a: number, b: number) => a * 4096 + b
      for (let pass = 0; pass < 3; pass++) {
        grid.clear()
        for (const p of t.pieces) { const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell) + 99); const list = grid.get(k); if (list) list.push(p); else grid.set(k, [p]) }
        for (const p of t.pieces) {
          const gx = Math.floor(p.x / cell), gy = Math.floor(p.y / cell) + 99, reach = Math.ceil(p.r / R * 0.9)
          for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (const q of grid.get(key(gx + i, gy + j)) ?? []) {
            if (q === p) continue
            const dx = q.x - p.x, dy = q.y - p.y, far = p.r + q.r, d2 = dx * dx + dy * dy
            if (d2 >= far * far || !d2) continue
            const d = Math.sqrt(d2), push = (far - d) / d * 0.25, heavy = q.r ** 2 / (q.r ** 2 + p.r ** 2) * 2
            p.x -= dx * push * heavy; p.y -= dy * push * heavy; q.x += dx * push * (2 - heavy); q.y += dy * push * (2 - heavy)
          }
          p.x = Math.max(t.x + p.r, Math.min(t.x + t.w - p.r, p.x))
          p.y = Math.min(t.floor - p.r, p.y)
        }
      }
      for (const p of t.pieces) {
        p.vx += (p.x - p.px) / dt * 0.75; p.vy += (p.y - p.py) / dt * 0.75
        const speed = Math.hypot(p.vx, p.vy)
        if (speed < 26) { p.vx *= 0.5; p.vy *= 0.5; p.spin *= 0.8 } else p.spin = p.spin * 0.97 + p.vx / p.r * 0.03
        if (speed > 1800) { p.vx *= 1800 / speed; p.vy *= 1800 / speed }
        p.fresh = Math.max(0, p.fresh - dt * 0.25)
        if (p.tag && (p.tag.left -= dt) <= 0) p.tag = undefined
      }
    }
  }
  const fill = () => { for (const t of tank) { t.pieces = []; for (let i = 0; i < Math.min(FULL, counts[t.kind]); i++) drop(t, false, true) } for (let i = 0; i < (still ? 260 : 60); i++) step(1 / 60) }

  const end = paint(el.querySelector('canvas')!, (x, w, h, _t, dt) => {
    if (!still) { step(dt / 2 || 0.008); step(dt / 2 || 0.008) }
    x.fillStyle = '#96c6f6'; x.fillRect(0, 0, wide ? w / 2 : w, wide ? h : h / 2)
    x.fillStyle = '#fff'; if (wide) x.fillRect(w / 2, 0, w / 2, h); else x.fillRect(0, h / 2, w, h / 2)
    for (const t of tank) {
      x.save(); x.beginPath(); x.rect(t.x, t.top, t.w, t.floor - t.top); x.clip()
      for (const p of t.pieces) {
        x.save(); x.translate(p.x, p.y); x.rotate(p.a)
        if (p.ball) {
          x.fillStyle = '#0c0c0d'; x.beginPath(); x.arc(0, 0, p.r, 0, 7); x.fill()
          x.fillStyle = x.strokeStyle = '#fff'; drawMark(x, -p.r * 0.62, -p.r * 0.62, p.r * 1.24, 0, 46)
        } else if (t.kind === 'star') {
          x.fillStyle = x.strokeStyle = p.fresh > 0 ? '#fff' : '#0c0c0d'; x.lineJoin = 'round'; x.lineWidth = p.r * 0.3
          traceStar(x, 0, 0, p.r * 0.98, 0.55); x.fill(); x.stroke()
        } else {
          x.fillStyle = p.fresh > 0 ? '#0c0c0d' : '#407ccc'; x.beginPath(); x.arc(0, 0, p.r, 0, 7); x.fill()
          x.fillStyle = '#fff'; x.beginPath(); x.arc(0, -p.r * 0.26, p.r * 0.27, 0, 7); x.fill(); x.beginPath(); x.arc(0, p.r * 0.62, p.r * 0.48, Math.PI, 0); x.fill()
        }
        x.restore()
      }
      // Names stand above the pieces they belong to.
      const size = Math.max(17, Math.min(W, H) * 0.036)
      x.font = `750 ${size}px 'Schibsted Grotesk Variable', system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'
      for (const p of t.pieces) {
        if (!p.tag) continue
        const width = x.measureText(p.tag.text).width + size * 1.5, height = size * 1.75
        const left = Math.max(t.x + 6, Math.min(t.x + t.w - width - 6, p.x - width / 2)), top = p.y - p.r - height - size * 0.4
        x.globalAlpha = Math.min(1, p.tag.left * 2)
        x.fillStyle = '#0c0c0d'; x.beginPath(); x.roundRect(left, top, width, height, height / 2); x.fill()
        x.beginPath(); x.moveTo(p.x - size * 0.35, top + height - 1); x.lineTo(p.x + size * 0.35, top + height - 1); x.lineTo(p.x, top + height + size * 0.35); x.fill()
        x.fillStyle = '#fff'; x.fillText(p.tag.text, left + width / 2, top + height * 0.53)
        x.globalAlpha = 1
      }
      x.restore()
    }
  }, (w, h) => {
    W = w; H = h; wide = w > h * 1.05
    tank = wide
      ? KINDS.map((kind, i) => ({ kind, x: i * w / 2, top: 0, w: w / 2, floor: h, pieces: [] }))
      : KINDS.map((kind, i) => ({ kind, x: 0, top: i * h / 2, w, floor: (i + 1) * h / 2, pieces: [] }))
    R = Math.sqrt(w * h * (wide ? 0.5 * 0.36 : 0.5 * 0.34) / (FULL * 3.9))
    const pad = Math.min(w, h) * 0.034
    words.forEach((e, i) => { e.style.left = `${(wide ? i * w / 2 : 0) + pad}px`; e.style.top = `${wide ? h * 0.12 : i ? h * 0.525 : h * 0.075}px` })
    scans.forEach((e, i) => { e.style.right = `${(wide ? (1 - i) * w / 2 : 0) + pad}px`; e.style.top = `${wide ? h * 0.135 : i ? h * 0.535 : h * 0.09}px` })
    fill()
  })

  return {
    arrive(who: Arrival, next) {
      clock.stop()
      counts = { ...next }
      const i = KINDS.indexOf(who.kind), t = tank[i]
      if (!t) return 1000
      for (const p of t.pieces) if (p.tag) p.tag.left = Math.min(p.tag.left, 0.4)
      drop(t, true).tag = { text: someone(who), left: who.hold / 1000 + 1.2 }
      if (who.goal) for (let k = 0; k < 26; k++) clock.at(k * 60, () => drop(t))
      clock.at(still ? 0 : 420, () => {
        numbers[i].set(counts[who.kind])
        put(words[i], '.goal', who.goal ? goalText(who.kind, counts[who.kind]) : `${someone(who)} ${did(who.kind)}`)
      })
      const total = who.hold + 1200
      clock.at(total, label)
      return total + 300
    },
    show(next) {
      clock.stop()
      const redo = KINDS.some(k => Math.abs(counts[k] - next[k]) > 0)
      counts = { ...next }
      numbers.forEach((n, i) => n.set(counts[KINDS[i]]))
      label()
      if (redo && W) fill()
    },
    extra(n) {
      const extras = [
        () => { leanLeft = 4.5; return 5600 },
        () => { for (let k = 0; k < 3; k++) clock.at(k * 750, () => { for (const t of tank) for (const p of t.pieces) { p.vy -= 170 + Math.random() * 260; p.vx += (Math.random() - 0.5) * 160 } }); return 4200 },
        // The logo comes by as a heavy ball, and leaves through the floor.
        () => {
          for (const [i, t] of tank.entries()) clock.at(i * 700, () => { const b = drop(t, true); b.r = R * 4.6; b.y = t.top - b.r; b.ball = true; b.vx = (i ? -1 : 1) * 260; b.fresh = 0; clock.at(4800, () => { t.pieces = t.pieces.filter(p => p !== b) }) })
          return 6400
        },
        // A wave runs through both piles.
        () => { for (let k = 0; k < 16; k++) clock.at(k * 90, () => { for (const t of tank) for (const p of t.pieces) if (Math.abs((p.x - t.x) / t.w - k / 15) < 0.034) p.vy -= 330 }); return 3600 },
      ]
      return extras[n % extras.length]()
    },
    stop() { clock.stop(); end(); el.remove() },
  }
}
