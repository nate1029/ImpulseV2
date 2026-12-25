// 4. The bench: an Impulse board wired to two number displays and a small
// screen. News travels down the wires; the camera moves in to read the name.
import { CODES } from './codes'
import { Clock, MARK_VIEW, did, goalText, someone, still, toGo, type Arrival, type Counts, type Kind, type MakeTheme } from './kit'

const TAIL = 'M512 826.7A314.7 314.7 0 0 0 805 397.2'
const LOOP = 'M667 238.2A314.7 314.7 0 0 0 197.3 512C197.3 610 239.5 689.2 320.3 689.2C456.8 689.2 617.7 524.2 696.4 394.8'
const SEGMENTS: Record<string, string> = { a: '12,4 52,4 46,12 18,12', b: '56,8 56,48 50,44 48,16', c: '56,54 56,94 48,86 50,58', d: '12,98 52,98 46,90 18,90', e: '8,54 8,94 16,86 14,58', f: '8,8 8,48 14,44 16,16', g: '14,51 20,46 44,46 50,51 44,56 20,56' }
const DIGITS: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' }
const ON = '#a9d3ff', OFF = '#17191e'
const SVG = 'http://www.w3.org/2000/svg'
type Wire = Kind | 'screen'

const mark = (color: string, weight: number) => `<g fill="none" stroke="${color}" stroke-width="${weight}" stroke-linecap="round"><path d="${TAIL}"/><path d="${LOOP}"/></g><circle cx="753" cy="302.3" r="58" fill="${color}"/>`
const display = (kind: Kind, [x, y]: number[], title: string) => `<g class="display" data-kind="${kind}" transform="translate(${x} ${y})"><rect width="390" height="226" rx="12" fill="#123a6e"/><rect x="6" y="6" width="378" height="214" rx="8" fill="none" stroke="#2f62a6" stroke-width="2"/>${[[20, 20], [370, 20], [20, 206], [370, 206]].map(([a, b]) => `<circle cx="${a}" cy="${b}" r="8" fill="#96c6f6" stroke="#dbe9f8" stroke-width="3"/>`).join('')}<rect x="38" y="34" width="314" height="134" rx="6" fill="#0a0a0c"/><g transform="translate(62 50)">${[0, 1, 2, 3].map(i => `<g class="digit" transform="translate(${i * 70} 0) skewX(-5)">${Object.entries(SEGMENTS).map(([s, p]) => `<polygon data-s="${s}" points="${p}" stroke-width="3.5" stroke-linejoin="round"/>`).join('')}</g>`).join('')}</g><text x="195" y="202" text-anchor="middle" fill="#fff" font-size="26" font-weight="700" letter-spacing="-.5">${title}</text></g>`
const board = ([x, y]: number[]) => `<g transform="translate(${x} ${y})"><path d="M14 0H396l16 16v52l18 18v150l-18 18v14H14a14 14 0 0 1-14-14V14A14 14 0 0 1 14 0Z" fill="#0f5e8c"/><rect x="-22" y="34" width="86" height="66" rx="4" fill="#c9ced6"/><rect x="-22" y="44" width="78" height="46" fill="#aeb5c0"/><rect x="-10" y="186" width="74" height="56" rx="4" fill="#1b1b1e"/><rect x="128" y="8" width="256" height="20" rx="2" fill="#141416"/><rect x="180" y="240" width="204" height="20" rx="2" fill="#141416"/>${Array.from({ length: 16 }, (_, i) => `<rect x="${133 + i * 15.6}" y="13" width="9" height="9" fill="#3a3a41"/>`).join('')}${Array.from({ length: 12 }, (_, i) => `<rect x="${186 + i * 16.4}" y="245" width="9" height="9" fill="#3a3a41"/>`).join('')}<rect x="196" y="164" width="182" height="46" rx="3" fill="#1b1b1e"/><circle cx="208" cy="187" r="6" fill="#0c0c0d"/>${Array.from({ length: 14 }, (_, i) => `<path d="M${204 + i * 12.8} 158v6M${204 + i * 12.8} 210v6" stroke="#c9ced6" stroke-width="4"/>`).join('')}<g transform="translate(94 52) scale(.095)">${mark('#fff', 50)}</g><text x="180" y="110" fill="#fff" font-size="33" font-weight="800" letter-spacing="-1">Impulse</text><circle class="flash" cx="392" cy="122" r="15" fill="#4ade80" opacity="0"/><rect x="383" y="116" width="18" height="11" rx="2" fill="#dff5e6" class="led"/></g>`

export const bench: MakeTheme = (host, start) => {
  const el = document.createElement('div')
  el.className = 'scene s-bench'
  host.append(el)
  const clock = new Clock()
  let counts: Counts = { ...start }
  const shown: Record<Kind, string> = { star: '', user: '' }
  let wide: boolean | null = null
  let screen = { x: 0, y: 0 }
  let size = [1, 1]
  let frames: number[] = []

  const all = <T extends Element>(sel: string) => [...el.querySelectorAll<T>(sel)]
  const light = (kind: Kind, text: string) => {
    shown[kind] = text
    const padded = text.slice(-4).padStart(4, ' ')
    all<SVGGElement>(`.display[data-kind="${kind}"] .digit`).forEach((g, i) => g.querySelectorAll('polygon').forEach((p) => {
      const color = (DIGITS[padded[i]] || '').includes(p.dataset.s!) ? ON : OFF
      p.setAttribute('fill', color); p.setAttribute('stroke', color)
    }))
  }
  const numbers = () => { light('star', String(counts.star)); light('user', String(counts.user)) }
  /** Two lines on the small screen; a long name gets smaller letters. */
  const write = (big: string, small: string) => {
    const [a, b] = all<SVGTextElement>('.oled text')
    all('.oled .eyes').forEach(e => e.setAttribute('display', 'none'))
    a.textContent = big; b.textContent = small
    a.setAttribute('font-size', String(Math.min(46, 430 / Math.max(1, big.length) * 1.12)))
    for (const t of [a, b]) t.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 })
  }
  const idle = () => write('Thank you!', toGo('star', counts.star))
  const eyes = () => { for (const t of all('.oled text')) t.textContent = ''; el.querySelector('.eyes')?.removeAttribute('display') }

  const build = () => {
    const now = host.clientWidth > host.clientHeight * 1.05
    if (now === wide) return
    wide = now
    const [w, h] = size = wide ? [1440, 960] : [1000, 1400]
    const at = wide ? { star: [70, 150], user: [980, 150], board: [505, 520], screen: [555, 175] } : { star: [60, 150], user: [550, 150], board: [285, 760], screen: [335, 490] }
    screen = { x: at.screen[0] + 165, y: at.screen[1] + 84 }
    const pins = at.board[1] + 16
    const wire = (kind: Wire, a: number, c: number, d: number, color: string) => {
      const path = `M${a} ${pins}C${a} ${pins + (d - pins) * 0.55} ${c} ${pins + (d - pins) * 0.35} ${c} ${d}`
      return `<path d="${path}" fill="none" stroke="#0c0c0d" stroke-opacity=".16" stroke-width="13" transform="translate(4 8)" stroke-linecap="round"/><path class="wire" data-kind="${kind}" d="${path}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round"/>`
    }
    const scan = (which: 'star' | 'join', x: number, y: number, a: string, b: string) => `<g transform="translate(${x} ${y})"><rect width="170" height="170" rx="14" fill="#fff"/><g transform="translate(14 14) scale(${142 / CODES[which][0]})"><path d="${CODES[which][1]}" fill="#0c0c0d" shape-rendering="crispEdges"/></g>${wide ? `<text x="0" y="208" class="t">${a} ${b}</text>` : `<text x="190" y="82" class="t">${a}</text><text x="190" y="116" class="t">${b}</text>`}</g>`
    el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="An Impulse board wired to two number displays and a small screen"><g class="camera">
      <g transform="translate(70 42)"><svg width="52" height="52" viewBox="${MARK_VIEW}">${mark('#0c0c0d', 46)}</svg><text x="66" y="39" font-size="40" font-weight="800" letter-spacing="-1.4" fill="#0c0c0d">Impulse</text></g>
      ${wire('star', at.board[0] + 190, at.star[0] + 195, at.star[1] + 218, '#fff')}${wire('user', at.board[0] + 330, at.user[0] + 195, at.user[1] + 218, '#fff')}${wire('screen', at.board[0] + 262, at.screen[0] + 165, at.screen[1] + 176, '#0c0c0d')}
      ${display('star', at.star, 'Stars on GitHub')}${display('user', at.user, 'People on Impulse')}
      <g class="oled" transform="translate(${at.screen})"><rect width="330" height="180" rx="10" fill="#123a6e"/><rect x="16" y="16" width="298" height="136" rx="4" fill="#050608"/><text x="165" y="84" text-anchor="middle" fill="#fff" font-weight="800" letter-spacing="-1"></text><text x="165" y="122" text-anchor="middle" fill="#96c6f6" font-size="19" font-weight="600"></text><g class="eyes" display="none" fill="#a9d3ff"><rect x="84" y="50" width="52" height="66" rx="16"/><rect x="194" y="50" width="52" height="66" rx="16"/></g></g>
      ${board(at.board)}<g class="news"></g>${scan('star', 70, wide ? 700 : 1150, 'Star us', 'on GitHub')}${scan('join', wide ? 1130 : 585, wide ? 700 : 1150, 'Create your', 'account')}</g></svg>`
    numbers()
    idle()
  }
  const watch = new ResizeObserver(build)
  watch.observe(host)
  build()
  const blink = setInterval(() => { if (!still) el.querySelector('.led')?.animate([{ fill: '#4ade80' }, { fill: '#dff5e6' }], { duration: 500 }) }, 1000)

  const camera = (scale: number) => {
    const g = el.querySelector<SVGGElement>('.camera')
    if (!g || still) return
    g.style.transform = scale === 1 ? '' : `translate(${size[0] / 2 - screen.x * scale}px, ${size[1] * 0.45 - screen.y * scale}px) scale(${scale})`
  }
  const travel = (kind: Wire, ms: number, then?: () => void) => {
    const path = el.querySelector<SVGPathElement>(`.wire[data-kind="${kind}"]`), home = el.querySelector('.news')
    if (!path || !home || still) return then?.()
    const length = path.getTotalLength(), began = performance.now()
    const dots = Array.from({ length: 7 }, (_, i) => {
      const dot = document.createElementNS(SVG, 'circle')
      dot.setAttribute('r', String(13 - i * 1.4)); dot.setAttribute('fill', kind === 'screen' ? '#fff' : '#407ccc')
      home.append(dot)
      return dot
    })
    const frame = (now: number) => {
      const k = Math.min(1.12, (now - began) / ms)
      dots.forEach((dot, i) => {
        const v = k - i * 0.02, p = path.getPointAtLength(length * Math.max(0, Math.min(1, v)))
        dot.setAttribute('cx', String(p.x)); dot.setAttribute('cy', String(p.y)); dot.setAttribute('opacity', v > 1 || v < 0 ? '0' : '1')
      })
      if (k < 1.12) { frames.push(requestAnimationFrame(frame)); return }
      for (const dot of dots) dot.remove()
      then?.()
    }
    frames.push(requestAnimationFrame(frame))
  }
  const flash = () => { if (!still) el.querySelector('.flash')?.animate([{ opacity: 0 }, { opacity: 0.6 }, { opacity: 0 }], { duration: 700 }) }
  const bright = (kind: Kind, times = 1) => { if (!still) for (const p of all<SVGPolygonElement>(`.display[data-kind="${kind}"] polygon`)) p.animate([{ fill: '#fff', stroke: '#fff' }, { fill: p.getAttribute('fill')!, stroke: p.getAttribute('stroke')! }], { duration: 650, iterations: times }) }
  const quiet = () => { clock.stop(); for (const f of frames) cancelAnimationFrame(f); frames = []; el.querySelector('.news')?.replaceChildren(); camera(1) }

  return {
    arrive(who: Arrival, next) {
      quiet()
      counts = { ...next }
      const n = counts[who.kind], big = who.goal ? 3200 : 0
      flash()
      travel(who.kind, 850, () => { light(who.kind, String(n)); bright(who.kind, who.goal ? 5 : 1) })
      clock.at(450, () => travel('screen', 500, () => { if (who.goal) write(goalText(who.kind, n), 'You did that'); else write(someone(who), did(who.kind)) }))
      clock.at(1100, () => camera(2.1))
      if (who.goal) clock.at(1100 + big, () => write(someone(who), did(who.kind)))
      clock.at(1100 + big + who.hold, () => camera(1))
      clock.at(2200 + big + who.hold, idle)
      return 2500 + big + who.hold
    },
    show(next) { quiet(); counts = { ...next }; numbers(); idle() },
    extra(n) {
      const extras = [
        // The small screen wakes up, looks round and blinks.
        () => {
          eyes(); camera(1.7)
          const g = el.querySelector<SVGGElement>('.eyes')!
          g.style.transformOrigin = '165px 84px'
          g.animate([{ transform: 'scaleY(.05)' }, { transform: 'none', offset: 0.06 }, { transform: 'none', offset: 0.18 }, { transform: 'translateX(-26px)', offset: 0.24 }, { transform: 'translateX(-26px)', offset: 0.38 }, { transform: 'translateX(26px)', offset: 0.45 }, { transform: 'translateX(26px)', offset: 0.6 }, { transform: 'none', offset: 0.66 }, { transform: 'none', offset: 0.72 }, { transform: 'scaleY(.05)', offset: 0.74 }, { transform: 'none', offset: 0.77 }, { transform: 'scaleY(.05)', offset: 0.8 }, { transform: 'none', offset: 0.83 }, { transform: 'none', offset: 0.96 }, { transform: 'scaleY(.05)' }], { duration: 5600, easing: 'ease-in-out' })
          clock.at(5600, () => { camera(1); idle() })
          return 6600
        },
        // The displays test every digit.
        () => { for (let i = 0; i < 20; i++) clock.at(i * 130, () => { const d = String(i % 10).repeat(4); light('star', d); light('user', d) }); clock.at(2600, () => { numbers(); bright('star'); bright('user') }); return 3400 },
        // Everything on the bench talks at once.
        () => { write('Hello!', 'Your board, your idea'); for (let i = 0; i < 14; i++) clock.at(i * 260, () => { flash(); travel((['star', 'screen', 'user'] as const)[i % 3], 700) }); clock.at(5200, idle); return 5400 },
        // A light runs round the displays.
        () => {
          const order = 'abcdef'
          for (let i = 0; i < 30; i++) clock.at(i * 95, () => { for (const p of all<SVGPolygonElement>('.digit polygon')) { const color = p.dataset.s === order[i % 6] ? ON : OFF; p.setAttribute('fill', color); p.setAttribute('stroke', color) } })
          clock.at(2900, numbers)
          return 3400
        },
      ]
      return extras[n % extras.length]()
    },
    stop() { quiet(); clearInterval(blink); watch.disconnect(); el.remove() },
  }
}
