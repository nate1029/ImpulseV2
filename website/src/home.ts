import './styles/base.css'
import './styles/home.css'
import { wireAccount } from './kit/account'
import { mountBench, mountShelf } from './kit/bench'
import { $, $$, animate } from './lib/canvas'
import { wireMarks } from './lib/mark'
import { Panel, words } from './lib/panel'
import { Grid, ICONS } from './lib/pixels'
import './lib/shell'
import { mountFooterSign } from './lib/signs'

wireMarks()
wireAccount()
mountBench($('#benchHost'))
mountShelf($('#shelf'))
mountFooterSign($<HTMLCanvasElement>('#sign'))

/* ── The sign ───────────────────────────────────────────────────────────── */
const HEAD = 'Say what your board should do'
let typed = ''
let scene = 0
let sceneAt = 0
let time = 0

function pulse(g: Grid, t: number) {
  const mid = Math.round(g.h * 0.5)
  const step = Math.min(g.w * 0.6, 60)
  for (let x = 0; x < g.w; x++) {
    const p = ((x + t * 26) % step) / step * 10
    const up = p > 3 && p < 7 ? (p < 4 ? p - 3 : p < 6 ? 1 - (p - 4) * 1 : -1 + (p - 6)) : 0
    const next = ((x + 1 + t * 26) % step) / step * 10
    const up2 = next > 3 && next < 7 ? (next < 4 ? next - 3 : next < 6 ? 1 - (next - 4) : -1 + (next - 6)) : 0
    g.line(x, mid - up * g.h * 0.4, x, mid - up2 * g.h * 0.4, 1, 2)
  }
}
function servo(g: Grid, t: number) {
  const s = Math.max(1, Math.round(g.h / 22))
  const cx = g.w / 2
  const cy = g.h - 5 * s
  g.rect(cx - 9 * s, cy - 2 * s, 18 * s, 7 * s)
  const a = Math.PI * (0.5 + 0.42 * Math.sin(t * 2))
  g.line(cx - s, cy - s, cx - s + Math.cos(a) * g.h * 0.66, cy - s - Math.sin(a) * g.h * 0.66, 1, 2 * s)
  g.disc(cx, cy, 2 * s, 0)
}
const SCENES: [number, (g: Grid) => void, boolean][] = [
  [5.5, g => words(g, HEAD), false],
  [4, g => pulse(g, time), true],
  [3, g => words(g, 'It writes the code'), false],
  [3, g => words(g, 'wires the parts'), false],
  [4, g => servo(g, time), true],
  [3, g => words(g, 'and runs it'), false],
]
const draw = () => sign.show(g => (typed ? words(g, typed) : SCENES[scene][1](g)))
const sign: Panel = new Panel($<HTMLCanvasElement>('#dots'), (w, h) => {
  const rows = w < 600 ? 62 : 38
  // Never so few columns that the longest word of the headline is cut.
  const pitch = Math.max(4.5, Math.min(h / rows, w / 40))
  return [Math.floor(w / pitch), Math.floor(h / pitch)]
}, () => queueMicrotask(() => { draw(); if (still) { sign.step(0, true); sign.paint() } }))

const still = animate(sign.canvas, (_t, dt) => {
  time += dt
  sceneAt += dt
  if (!typed && sceneAt > SCENES[scene][0]) { scene = (scene + 1) % SCENES.length; sceneAt = 0; draw() }
  else if (!typed && SCENES[scene][2] && Math.floor(time * 11) !== Math.floor((time - dt) * 11)) sign.show(SCENES[scene][1], 0.02)
  sign.step(dt)
  sign.paint()
})
const input = $<HTMLInputElement>('#line')
input.addEventListener('input', () => {
  typed = input.value.trim()
  scene = 0
  sceneAt = 0
  draw()
  if (still) { sign.step(0, true); sign.paint() }
})
$('#say').addEventListener('submit', e => e.preventDefault())
// A phone's keyboard covers half the page: the sign moves into the half that is left.
const view = window.visualViewport
view?.addEventListener('resize', () => {
  const typing = document.activeElement === input && view.scale === 1 && view.height < innerHeight - 120 && view.height > 280
  const box = $('.board-sign')
  box.style.height = box.style.minHeight = typing ? `${view.height}px` : ''
  if (typing) scrollTo({ top: 0, behavior: 'instant' })
})

/* ── The sound of discs landing (off until asked for) ───────────────────── */
let audio: AudioContext | null = null
let click: AudioBuffer | null = null
const sound = $('#sound')
sound.addEventListener('click', () => {
  if (!audio) {
    audio = new AudioContext()
    click = audio.createBuffer(1, 700, 44100)
    const d = click.getChannelData(0)
    for (let i = 0; i < 700; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / 70)
  }
  const on = sound.getAttribute('aria-pressed') !== 'true'
  sound.setAttribute('aria-pressed', String(on))
  sound.textContent = on ? 'Sound on' : 'Sound off'
  if (on) audio.resume(); else audio.suspend()
})
sign.onFlip = (n) => {
  if (!audio || audio.state !== 'running') return
  const s = audio.createBufferSource()
  const g = audio.createGain()
  s.buffer = click
  s.playbackRate.value = 0.8 + Math.random() * 0.5
  g.gain.value = Math.min(0.32, 0.03 + n * 0.004)
  s.connect(g).connect(audio.destination)
  s.start()
}

/* ── Four small panels: they blink over when you point at them ──────────── */
for (const el of $$('[data-icon]')) {
  const art = ICONS[el.dataset.icon!]
  let negative = false
  const panel: Panel = new Panel($<HTMLCanvasElement>('canvas', el), () => [20, 20], () => queueMicrotask(() => { paint(); if (still) { panel.step(0, true); panel.paint() } }))
  const paint = () => panel.show((g) => { if (negative) g.data.fill(1); g.art(art, 2, 2, 1, negative ? 0 : 1) }, 0.25)
  el.addEventListener('pointerenter', () => { negative = !negative; paint() })
  const stillToo = animate(panel.canvas, (_t, dt) => { panel.step(dt, stillToo); panel.paint() }, 40)
}
