// The sign in the footer: the headline, then one project from code to board.
import { drawMark, easeLap } from './mark'
import { BRIGHT, FlipSign, words, type Grid } from './flip'
import { BOX_H, BOX_W, circuit, code, measure, upload } from './pictures'

/** Runs a picture in its own box, wherever that is on the sign. */
function boxed(g: Grid, x: number, y: number, draw: () => void) {
  g.ox = Math.round(x); g.oy = Math.round(y)
  draw()
  g.ox = g.oy = 0
}

/** The mark, its dot making a lap every few seconds. */
function mark(g: Grid, t: number, v = BRIGHT, share = 0.82) {
  const size = Math.min(g.w, g.h) * share
  const k = ((t % 9) - 1) / 2.4
  g.ink(v, ctx => drawMark(ctx, (g.w - size) / 2, (g.h - size) / 2, size, k > 0 && k < 1 ? easeLap(k) : 0, 40))
}

const HEADLINE = ['A better way\nto build with\nhardware.', 'A better\nway to\nbuild with\nhardware.']
type Scene = { for: number; rate?: number; say?: string; show?: (g: Grid, t: number) => void }
const SCENES: Scene[] = [
  { for: 9 },
  { for: 4.5, rate: 14, say: 'Writes the code.', show: code },
  { for: 6.5, rate: 14, say: 'Wires the circuit.', show: circuit },
  { for: 6.5, rate: 12, say: 'Proves it works.', show: (g, t) => measure(g, t, 2.8) },
  { for: 7.5, rate: 14, say: 'Uploads when you approve.', show: (g, t) => upload(g, t, 2.6) },
  { for: 5.5, rate: 16, show: mark },
]

export async function mountFooterSign(canvas: HTMLCanvasElement) {
  // The large words are cut from the page's typeface, so it has to be here first.
  await Promise.race([document.fonts.load('700 40px "Schibsted Grotesk Variable"'), new Promise(r => setTimeout(r, 1500))]).catch(() => {})
  let scene = 0
  const sign = new FlipSign(canvas, {
    brush: 1.5,
    plan: (w, h) => {
      // Wide screens want about 150 columns; phones enough for the headline in three lines.
      const pitch = w < 700 ? w / 84 : Math.max(7, Math.min(13, w / 150, h / 62))
      return [w / pitch, h / pitch]
    },
    draw: (g, t) => {
      const pad = Math.max(3, Math.round(g.w * 0.04))
      const now = SCENES[scene]
      if (!now.show) return void words(g, HEADLINE, pad, 2, g.w - pad * 2, g.h - 4, { most: g.h * 0.62 })
      if (!now.say) return now.show(g, t)
      if (g.w > g.h * 1.5 && g.h >= BOX_H - 12) {
        const x = Math.round(g.w * 0.5)
        boxed(g, Math.max(2, (x - BOX_W) / 2 + 3), (g.h - BOX_H) / 2, () => now.show!(g, t))
        words(g, now.say, x + 6, 2, g.w - x - 6 - pad, g.h - 4, { align: 0, most: g.h * 0.36 })
      } else if (g.h >= BOX_H + 16) {
        boxed(g, (g.w - BOX_W) / 2, 3, () => now.show!(g, t))
        words(g, now.say, 3, BOX_H + 4, g.w - 6, g.h - BOX_H - 6)
      } else words(g, now.say, pad, 2, g.w - pad * 2, g.h - 4, { most: g.h * 0.62 })
    },
  })
  sign.onTick = () => {
    if (sign.t < SCENES[scene].for) return
    scene = (scene + 1) % SCENES.length
    sign.rate = SCENES[scene].rate ?? 0
    sign.begin(0.6)
  }
}

/** Behind the account page: resting discs. */
export function mountBackdrop(canvas: HTMLCanvasElement) {
  new FlipSign(canvas, {
    brush: 1.5,
    plan: (w, h) => { const pitch = Math.max(5, Math.min(11, w / 120)); return [w / pitch, h / pitch] },
    draw: () => {},
  })
}
