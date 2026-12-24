// The bench on the home page: a replayed chat on the left, a board that
// really runs on the right. Loaded only when the visitor scrolls near it.
import '@wokwi/elements/dist/esm/arduino-uno-element.js'
import '@wokwi/elements/dist/esm/led-element.js'
import '@wokwi/elements/dist/esm/potentiometer-element.js'
import '@wokwi/elements/dist/esm/resistor-element.js'
import '@wokwi/elements/dist/esm/servo-element.js'
import { reducedMotion } from '../lib/shell'
import { lap, markSvg } from '../lib/mark'
import { SCENES, type Scene, type SceneId } from './scenes'
import { Uno } from './uno'

const MAX_LINES = 120
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!

const thread = $<HTMLElement>('#thread')
const board = $<HTMLElement>('#board')
const serial = $<HTMLElement>('#pane-serial')
const code = $<HTMLElement>('#pane-code')
const knob = $<HTMLElement>('#knob')
const knobInput = $<HTMLInputElement>('#knobInput')
const readout = $<HTMLOutputElement>('#readout')
const simLed = $<HTMLElement>('#simLed')
const simStatus = $<HTMLElement>('#simStatus')
const rows = [...document.querySelectorAll<HTMLButtonElement>('[data-scene]')]
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.tabs [role="tab"]')]

type PartElement = HTMLElement & Record<string, unknown>

let uno: Uno | null = null
let parts: Record<string, PartElement> = {}
let scene: Scene = SCENES.fade
let run = 0
let visible = true

function el(tag: string, cls = '', text = '') {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

function led(state: string) {
  const e = el('span', 'led')
  if (state) e.dataset.state = state
  return e
}

const wait = (ms: number) => new Promise(r => setTimeout(r, reducedMotion() ? 0 : ms))

function status(state: '' | 'amber' | 'green', text: string) {
  if (state) simLed.dataset.state = state
  else delete simLed.dataset.state
  simStatus.textContent = text
}

/* ── The board ─────────────────────────────────────────────────────────── */

function drawBoard() {
  const [w, h] = scene.size
  const inner = el('div', 'board-in')
  inner.style.width = `${w}px`
  inner.style.height = `${h}px`
  // The drawing is described in words; the slider below it is the labelled knob.
  inner.setAttribute('aria-hidden', 'true')
  parts = {}
  for (const p of scene.parts) {
    const e = document.createElement(p.tag) as PartElement
    for (const [k, v] of Object.entries(p.attrs ?? {})) e.setAttribute(k, v)
    e.style.left = `${p.x}px`
    e.style.top = `${p.y}px`
    parts[p.id] = e
    inner.append(e)
  }
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
  svg.setAttribute('aria-hidden', 'true')
  for (const wire of scene.wires) {
    const path = document.createElementNS(NS, 'path')
    path.setAttribute('d', wire.d)
    path.style.stroke = wire.color
    svg.append(path)
  }
  inner.append(svg)
  board.replaceChildren(el('p', 'sr-only', scene.alt), inner)
  parts.pot?.addEventListener('input', () => setKnob(Number(parts.pot.value)))
  // The board's own reset button starts the sketch again.
  parts.uno?.addEventListener('button-press', () => {
    if (!uno) return
    uno.stop()
    powerOn()
  })
  // Hidden from screen readers, so nothing in the drawing takes keyboard focus.
  for (const part of Object.values(parts) as (PartElement & { updateComplete: Promise<unknown> })[]) {
    part.updateComplete.then(() => part.shadowRoot!.querySelectorAll<HTMLElement>('input, [tabindex]').forEach(e => { e.tabIndex = -1 }))
  }
  fit()
}

function fit() {
  const inner = board.querySelector<HTMLElement>('.board-in')
  if (!inner || !board.clientWidth) return
  const [w, h] = scene.size
  const scale = Math.min(board.clientWidth / w, board.clientHeight / h, 1.5)
  inner.style.transform = `translate(-50%, -50%) scale(${scale})`
}

function setKnob(value: number) {
  knobInput.value = String(value)
  if (parts.pot) parts.pot.value = value
  if (uno) uno.a0 = value
}

/* ── Serial and code ───────────────────────────────────────────────────── */

let line = ''
function serialChar(c: string) {
  if (c === '\r') return
  if (c !== '\n') { line += c; return }
  const stick = serial.scrollHeight - serial.scrollTop - serial.clientHeight < 30
  serial.append(el('div', '', line))
  line = ''
  while (serial.childElementCount > MAX_LINES) serial.firstElementChild!.remove()
  if (stick) serial.scrollTop = serial.scrollHeight
}

const TOKEN = /(\/\/.*)|("[^"]*")|(#\w+)|\b(const|int|bool|void|if|true|false)\b|\b(\d+)\b/g
function drawCode(text: string) {
  const pre = el('pre')
  let at = 0
  for (const m of text.matchAll(TOKEN)) {
    pre.append(text.slice(at, m.index))
    pre.append(el('span', m[1] ? 'c' : m[2] ? 's' : m[5] ? 'n' : 'k', m[0]))
    at = m.index + m[0].length
  }
  pre.append(text.slice(at))
  code.replaceChildren(pre)
}

/* ── Running a scene ───────────────────────────────────────────────────── */

function powerOn() {
  const u = new Uno(scene.hex)
  uno = u
  u.onSerial = serialChar
  setKnob(Number(knobInput.value))
  if (parts.uno) parts.uno.ledPower = true
  let glow = 0
  let shown = ''
  u.onFrame = ({ duty9, pulse9, high13 }) => {
    if (parts.uno) parts.uno.led13 = high13
    let text = ''
    if (parts.led) {
      glow += (duty9 - glow) * 0.35
      parts.led.value = glow > 0.01
      parts.led.brightness = glow
      text = `pin 9 at ${Math.round(glow * 100)}%`
    } else if (parts.servo) {
      // The Servo library's range: 544 to 2400 µs for 0 to 180 degrees.
      const angle = Math.max(0, Math.min(180, (pulse9 - 544) / 1856 * 180))
      if (pulse9 > 400) parts.servo.angle = angle
      text = `${Math.round(angle)} degrees`
    } else text = high13 ? 'pin 13 high' : 'pin 13 low'
    if (text !== shown) readout.textContent = shown = text
  }
  if (visible && !document.hidden) u.start()
  status('green', 'Running')
}

async function play(id: SceneId) {
  const mine = ++run
  const stale = () => mine !== run
  uno?.stop()
  uno = null
  scene = SCENES[id]
  for (const row of rows) {
    const on = row.dataset.scene === id
    row.setAttribute('aria-pressed', String(on))
    row.firstElementChild!.toggleAttribute('data-state', false)
    if (on) row.firstElementChild!.setAttribute('data-state', 'amber')
  }
  line = ''
  serial.replaceChildren()
  readout.textContent = ''
  knob.hidden = !scene.knob
  drawCode(scene.code)
  drawBoard()
  status('amber', 'Building')

  const bubble = el('div', 'bubble', scene.ask)
  const steps = el('ul', 'steps')
  const agent = el('p', 'agent')
  agent.innerHTML = `${markSvg(50)}<span>Working</span>`
  const rest = lap(agent.querySelector<SVGElement>('.mark')!, { ms: 1250, keep: true })
  thread.replaceChildren(bubble, agent, steps)
  await wait(450)
  for (const text of scene.steps) {
    if (stale()) return
    const item = el('li')
    const light = led('amber')
    light.dataset.pulse = ''
    item.append(light, el('span', '', text))
    steps.append(item)
    await wait(620)
    delete light.dataset.pulse
    light.dataset.state = 'green'
  }
  if (stale()) return
  rest()
  agent.lastElementChild!.textContent = 'Impulse'
  thread.append(el('p', 'reply', scene.reply))
  rows.find(r => r.dataset.scene === id)?.firstElementChild!.setAttribute('data-state', 'green')
  powerOn()
}

/* ── Tabs, visibility ──────────────────────────────────────────────────── */

function select(tab: HTMLButtonElement) {
  for (const t of tabs) {
    const on = t === tab
    t.setAttribute('aria-selected', String(on))
    t.tabIndex = on ? 0 : -1
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on
  }
  if (tab.id === 'tab-sim') fit()
  if (tab.id === 'tab-serial') serial.scrollTop = serial.scrollHeight
}

tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => select(tab))
  tab.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    const next = tabs[(i + step + tabs.length) % tabs.length]
    select(next)
    next.focus()
  })
})
for (const row of rows) row.addEventListener('click', () => play(row.dataset.scene as SceneId))
knobInput.addEventListener('input', () => setKnob(Number(knobInput.value)))
new ResizeObserver(fit).observe(board)

const sync = () => {
  if (visible && !document.hidden) uno?.start()
  else uno?.stop()
}
new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync() }).observe($('#app'))
document.addEventListener('visibilitychange', sync)

export const start = () => play('fade')
