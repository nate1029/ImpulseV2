// The parts shelf: the app's own part drawings, alive. Touch one and the LCD
// says what it is. Loaded only when the visitor scrolls near it.
import '@wokwi/elements/dist/esm/7segment-element.js'
import '@wokwi/elements/dist/esm/analog-joystick-element.js'
import '@wokwi/elements/dist/esm/dht22-element.js'
import '@wokwi/elements/dist/esm/esp32-devkit-v1-element.js'
import '@wokwi/elements/dist/esm/hc-sr04-element.js'
import '@wokwi/elements/dist/esm/lcd1602-element.js'
import '@wokwi/elements/dist/esm/led-bar-graph-element.js'
import '@wokwi/elements/dist/esm/led-ring-element.js'
import '@wokwi/elements/dist/esm/membrane-keypad-element.js'
import '@wokwi/elements/dist/esm/neopixel-matrix-element.js'
import '@wokwi/elements/dist/esm/pir-motion-sensor-element.js'
import '@wokwi/elements/dist/esm/pushbutton-element.js'
import '@wokwi/elements/dist/esm/rotary-dialer-element.js'
import '@wokwi/elements/dist/esm/servo-element.js'
import '@wokwi/elements/dist/esm/ssd1306-element.js'
import '@wokwi/elements/dist/esm/stepper-motor-element.js'
import { dotAt, easeLap } from '../lib/mark'
import { reducedMotion } from '../lib/shell'

type PartElement = HTMLElement & Record<string, any>
interface Item { tag: string; name: string; scale?: number; attrs?: Record<string, string>; tick?: (e: PartElement, t: number) => void }

const SEGMENTS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]
const digit = (n: number) => Array.from({ length: 8 }, (_, i) => SEGMENTS[n] >> i & 1)

/** The Impulse mark on an 8 × 8 matrix, row by column. */
const MARK = ['..####..', '.#....##', '#.....##', '#....#..', '#...#..#', '.###...#', '......#.', '...###..'].flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [[x, y]] : [])))

const ITEMS: Item[] = [
  { tag: 'wokwi-hc-sr04', name: 'Distance sensor' },
  { tag: 'wokwi-led-ring', name: 'NeoPixel ring', attrs: { pixels: '16' }, tick: (e, t) => {
    for (let i = 0; i < 16; i++) {
      const d = ((t * 9 - i) % 16 + 16) % 16
      const v = Math.max(0, 1 - d / 7)
      e.setPixel(i, { r: 0.35 * v * v, g: 0.62 * v * v, b: v })
    }
  } },
  { tag: 'wokwi-servo', name: 'Servo motor', scale: 0.85, attrs: { horn: 'single' }, tick: (e, t) => { e.angle = 90 + 80 * Math.sin(t * 1.1) } },
  { tag: 'wokwi-membrane-keypad', name: 'Keypad 4x4', scale: 0.72 },
  { tag: 'wokwi-7segment', name: '4 digit display', attrs: { digits: '4', pins: 'none', color: '#ff5c5c' }, tick: (e, t) => {
    const n = Math.floor(t * 10) % 10000
    e.values = [1000, 100, 10, 1].flatMap(p => digit(Math.floor(n / p) % 10))
  } },
  { tag: 'wokwi-esp32-devkit-v1', name: 'ESP32 DevKit', scale: 0.8 },
  { tag: 'wokwi-ssd1306', name: 'OLED display', tick: (e, t) => {
    const img = e.imageData as ImageData
    img.data.fill(0)
    const put = (x: number, y: number) => {
      const at = (Math.round(31.5 - y * 27) * 128 + Math.round(63.5 + x * 27)) * 4
      img.data[at] = 110; img.data[at + 1] = 190; img.data[at + 2] = 255; img.data[at + 3] = 255
    }
    // The Impulse mark, its dot making a lap every few seconds.
    const turn = t % 6 / 2.4
    const [dx, dy] = dotAt(turn < 1 ? easeLap(turn) : 0)
    const line = (x: number, y: number) => { if (Math.hypot(x - dx, y - dy) > 0.3) { put(x, y); put(x * 0.965, y * 0.965) } }
    for (let i = 0; i < 400; i++) line(...dotAt(i / 400))
    for (let i = 0; i <= 160; i++) { const r = (i / 160 * 131 - 90) * Math.PI / 180; line(Math.cos(r) * 0.954, Math.sin(r) * 0.954) }
    for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) if (x * x + y * y < 23) put(dx + x / 27, dy + y / 27)
    e.redraw()
  } },
  { tag: 'wokwi-dht22', name: 'Climate sensor', scale: 0.8 },
  { tag: 'wokwi-stepper-motor', name: 'Stepper motor', scale: 0.62, attrs: { size: '17', arrow: '#ffcc33' }, tick: (e, t) => { e.angle = Math.floor(t * 20) * 1.8 * 4 % 360 } },
  { tag: 'wokwi-neopixel-matrix', name: 'LED matrix 8x8', scale: 0.62, attrs: { rows: '8', cols: '8' }, tick: (e, t) => {
    const beat = 0.35 + 0.65 * Math.max(0, Math.sin(t * 2.4)) ** 2
    for (const [r, c] of MARK) e.setPixel(r, c, { r: 0.3 * beat, g: 0.85 * beat, b: 0.5 * beat })
  } },
  { tag: 'wokwi-analog-joystick', name: 'Joystick' },
  { tag: 'wokwi-led-bar-graph', name: 'LED bar graph', attrs: { color: 'GYR' }, tick: (e, t) => {
    const n = 5 + 4.6 * Math.sin(t * 1.7) * Math.cos(t * 0.6)
    e.values = Array.from({ length: 10 }, (_, i) => Number(i < n))
  } },
  { tag: 'wokwi-pir-motion-sensor', name: 'Motion sensor' },
  { tag: 'wokwi-rotary-dialer', name: 'Phone dial', scale: 0.55 },
  { tag: 'wokwi-pushbutton', name: 'Push button', attrs: { color: 'green' } },
]

export function fillShelf(shelf: HTMLElement) {
  const lcd = document.createElement('wokwi-lcd1602') as PartElement
  lcd.setAttribute('pins', 'none')
  const say = (a: string, b: string) => { lcd.text = a.padEnd(16).slice(0, 16) + b.padEnd(16).slice(0, 16) }
  say('Touch a part', `${ITEMS.length} of 91 here`)

  const slot = (part: PartElement, name: string, scale = 1, big = false) => {
    const box = document.createElement('div')
    box.className = big ? 'slot slot-lcd' : 'slot'
    const inner = document.createElement('div')
    inner.style.setProperty('--scale', String(scale))
    inner.append(part)
    box.append(inner)
    if (!big) {
      box.title = name
      box.addEventListener('pointerenter', () => say(name, 'ready to wire'))
      box.addEventListener('pointerdown', () => say(name, 'ready to wire'))
    }
    return box
  }

  const live: [PartElement, (e: PartElement, t: number) => void][] = []
  const boxes = ITEMS.map((item) => {
    const part = document.createElement(item.tag) as PartElement
    for (const [k, v] of Object.entries(item.attrs ?? {})) part.setAttribute(k, v)
    if (item.tick) live.push([part, item.tick])
    return slot(part, item.name, item.scale)
  })
  boxes.splice(7, 0, slot(lcd, 'LCD', 1, true))
  shelf.replaceChildren(...boxes)
  // The drawings are decoration for screen readers: one sentence says it all.
  const words = document.createElement('p')
  words.className = 'sr-only'
  words.textContent = `Some of the parts: ${ITEMS.map(i => i.name).join(', ')}.`
  shelf.before(words)
  shelf.setAttribute('aria-hidden', 'true')
  for (const part of shelf.querySelectorAll<PartElement>('.slot > div > *')) {
    part.updateComplete?.then(() => part.shadowRoot?.querySelectorAll<HTMLElement>('input, button, [tabindex]').forEach(e => { e.tabIndex = -1 }))
  }

  let raf = 0
  let last = 0
  let turn = 0
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)
    if (now - last < 15) return
    last = now
    // Two parts at a time: all eight at once is more than a phone can draw in one frame.
    for (let i = 0; i < 2; i++) { const [e, tick] = live[turn++ % live.length]; tick(e, now / 1000) }
  }
  // First frame once every part has drawn itself.
  Promise.all(live.map(([e]) => e.updateComplete)).then(() => {
    for (const [e, tick] of live) tick(e, 1.3)
    if (reducedMotion()) return
    new IntersectionObserver(([v]) => {
      cancelAnimationFrame(raf)
      if (v.isIntersecting) raf = requestAnimationFrame(frame)
    }).observe(shelf)
  })
}
