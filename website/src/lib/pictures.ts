// The pictures the signs show: one project, a parking sensor on an Arduino
// Uno, from the request to the running board. Each is drawn in a box of
// BOX_W × BOX_H discs; `t` is seconds since it appeared.
import { BAD, BLUE, BRIGHT, OK, type Grid } from './flip'

export const BOX_W = 72, BOX_H = 60

const blink = (t: number, hz: number) => (t * hz) % 1 < 0.5
const TICK: [number, number][] = [[1, 3], [2, 4], [3, 5], [4, 4], [5, 3], [6, 2], [7, 1]]
function tick(g: Grid, x: number, y: number, v = BRIGHT, s = 1) { for (const [i, j] of TICK) { g.rect(x + i * s, y + j * s, s, s, v); g.rect(x + i * s, y + (j - 1) * s, s, s, v) } }
function cross(g: Grid, x: number, y: number, n: number, v = BAD) { for (let i = 0; i < n; i++) { g.rect(x + i, y + i, 2, 1, v); g.rect(x + n - 1 - i, y + i, 2, 1, v) } }

/** An Arduino Uno, 46 × 32. */
function uno(g: Grid, x: number, y: number, light: boolean) {
  g.frame(x, y, 46, 32)
  g.rect(x - 3, y + 5, 10, 8); g.rect(x - 1, y + 23, 8, 6)
  for (let i = 0; i < 13; i++) g.rect(x + 18 + i * 2, y + 3, 1, 2)
  for (let i = 0; i < 11; i++) g.rect(x + 22 + i * 2, y + 27, 1, 2)
  g.rect(x + 20, y + 17, 20, 5)
  for (let i = 0; i < 10; i++) { g.set(x + 20 + i * 2, y + 15); g.set(x + 20 + i * 2, y + 23) }
  g.rect(x + 12, y + 9, 3, 3, light ? BRIGHT : 0)
  if (!light) g.frame(x + 12, y + 9, 3, 3)
}

/** An HC-SR04 distance sensor, 30 × 13, its four pins below at x + 11, 13, 15 and 17. */
function sensor(g: Grid, x: number, y: number) {
  g.frame(x, y, 30, 13)
  g.ring(x + 6, y + 6, 4, BRIGHT); g.ring(x + 23, y + 6, 4, BRIGHT)
  for (let i = 0; i < 4; i++) g.rect(x + 11 + i * 2, y + 13, 1, 2)
}

/** The sketch being written, line by line. */
export function code(g: Grid, t: number) {
  const LINES: [number, number[]][] = [[0, [7, 12]], [0, [7, 9]], [0, []], [0, [8, 14]], [4, [15, 10]], [4, [12]], [0, [2]], [0, []], [0, [8, 12]], [4, [22, 9]], [4, [9, 17]], [4, [13]], [4, [22, 8]], [4, [13]], [0, [2]]]
  let left = t * 74
  LINES.forEach(([indent, parts], row) => {
    let x = 6 + indent
    parts.forEach((n, i) => { g.rect(x, 1 + row * 4, Math.max(0, Math.min(n, left)), 2, i % 2 ? BLUE : BRIGHT); left -= n; x += n + 2 })
  })
}

/** The sensor and the board, joined by four wires, one after another. */
export function circuit(g: Grid, t: number) {
  const X = 8, Y = 25
  uno(g, X, Y, t > 4.6 && blink(t, 1.97))
  sensor(g, 34, 1)
  // Its pins are 5V, trigger, echo and ground. The signals go straight to pins 7
  // and 6; power goes round one side of the board and ground round the other.
  const wires: [number, number][][] = [
    [[45, 16], [45, 18], [1, 18], [1, 60], [32, 60], [32, 54]],
    [[47, 16], [47, 20], [38, 20], [38, 27]],
    [[49, 16], [49, 22], [40, 22], [40, 27]],
    [[51, 16], [51, 18], [59, 18], [59, 60], [34, 60], [34, 54]],
  ]
  wires.forEach((w, i) => g.wire(w, (t - 0.5 - i * 0.9) * (i % 3 ? 26 : 120), BRIGHT))
}

/** Pin 13 measured: first wrong, then right. Real results of the check. */
export function measure(g: Grid, t: number, wrongFor = 4.2) {
  const good = t > wrongFor
  const hz = good ? 1.97 : 1.24
  g.label(good ? '1.97' : '1.24', 0, 1, BRIGHT, 3)
  if (good) tick(g, 55, 5, OK, 2); else cross(g, 58, 6, 11, BAD)
  g.label('Hz on pin 13', 0, 27)
  trace(g, 0, 40, BOX_W, 16, x => blink((x + Math.floor(t * 6)) / 13, hz))
}

/** A signal as a line one disc thick, high or low at each x. */
function trace(g: Grid, x0: number, y: number, w: number, h: number, high: (x: number) => boolean, v = BRIGHT) {
  let before = high(-1)
  for (let x = 0; x < w; x++) {
    const now = high(x)
    if (now !== before) g.rect(x0 + x, y, 1, h, v)
    g.set(x0 + x, now ? y : y + h - 1, v)
    before = now
  }
}

/** The cable goes in and the board is found; the upload waits until someone approves. */
export function upload(g: Grid, t: number, approved: number | null) {
  const since = approved === null ? -1 : t - approved
  const X = 23, Y = 3
  const done = since > 3
  uno(g, X, Y, done && blink(since, 1.97))
  const gap = Math.max(0, 7 - Math.floor(Math.max(0, t - 0.7) * 14))
  const nose = X - 4 - gap
  g.rect(nose - 3, Y + 7, 4, 4, BRIGHT); g.rect(nose - 11, Y + 5, 8, 8, BRIGHT)
  if (nose - 11 > 0) g.rect(0, Y + 8, nose - 11, 2, BRIGHT)
  if (gap) return
  g.label(since < 0 ? 'Upload?' : done ? 'Running' : 'Upload', 23, 41, done ? OK : BRIGHT)
  if (since < 0) return
  const part = Math.min(1, Math.max(0, (since - 0.2) / 2.6))
  g.frame(23, 51, 46, 5, done ? OK : BLUE)
  g.rect(24, 52, Math.round(44 * part), 3, done ? OK : BRIGHT)
}
