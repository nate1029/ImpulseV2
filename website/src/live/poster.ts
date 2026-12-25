// 2. The poster: one half blue, one half white, numbers as large as they fit.
import { $ } from '../lib/canvas'
import { Clock, NAME, Rolling, STAR_PATH, code, did, element, put, someone, still, toGo, type Kind, type MakeTheme } from './kit'

const half = (kind: Kind, title: string) => `<section class="half" data-kind="${kind}"><h2>${title}</h2><span></span><p class="goal"></p>
  <svg class="flood" viewBox="0 0 100 100" aria-hidden="true">${kind === 'star' ? `<path d="${STAR_PATH}" fill="#0c0c0d"/>` : '<circle cx="50" cy="50" r="42" fill="#407ccc"/>'}</svg>
  <div class="big plus"><b>+1</b></div><div class="big who"><b></b><small></small></div></section>`

export const poster: MakeTheme = (host, start) => {
  const el = element('scene s-poster', `<i class="sheet"></i>${half('star', 'Stars on GitHub')}${half('user', 'People on Impulse')}<i class="ball"></i><footer>${NAME}${code('star', 'Scan to<br>star us')}${code('join', 'Scan to<br>join')}</footer>`)
  host.append(el)
  const clock = new Clock()
  const halves = Object.fromEntries([...el.querySelectorAll<HTMLElement>('.half')].map(h => [h.dataset.kind, h])) as Record<Kind, HTMLElement>
  const numbers = {} as Record<Kind, Rolling>
  const fits: (() => void)[] = []
  let counts = { ...start }
  for (const kind of ['star', 'user'] as const) {
    const box = halves[kind]
    const number = numbers[kind] = new Rolling($('span', box), counts[kind])
    const fit = () => { number.el.style.fontSize = `${Math.min(box.clientWidth * 0.88 / (Math.max(2, number.length) * 0.665), box.clientHeight * 0.6)}px` }
    number.onChange = fit
    fits.push(fit)
    put(box, '.goal', toGo(kind, counts[kind]))
  }
  const sheet = $('.sheet', el)
  const watch = new ResizeObserver(() => {
    fits.forEach(f => f())
    // The blue lies exactly under the first half, and moves over by its own size.
    sheet.style.width = `${halves.star.offsetWidth}px`; sheet.style.height = `${halves.star.offsetHeight}px`
  })
  watch.observe(el)

  /** Words as large as the half allows. */
  const large = (box: HTMLElement, line: HTMLElement) => {
    line.style.fontSize = '100px'
    line.style.fontSize = `${Math.min(100 * box.clientWidth * 0.86 / line.offsetWidth, box.clientHeight * 0.34)}px`
  }
  const quiet = () => { clock.stop(); for (const a of el.getAnimations({ subtree: true })) if (!(a instanceof CSSTransition)) a.cancel(); el.removeAttribute('data-swapped') }

  return {
    arrive(who, next) {
      quiet()
      counts = { ...next }
      const box = halves[who.kind], n = counts[who.kind]
      const flood = $('.flood', box), plus = $('.plus', box), name = $('.who', box)
      put(plus, 'b', who.goal ? n.toLocaleString('en') : '+1')
      put(name, 'b', someone(who))
      put(name, 'small', did(who.kind))
      large(box, $('b', plus)); large(box, $('b', name))
      const first = who.goal ? 2800 : 1000, total = 650 + first + who.hold + 700
      const at = (ms: number) => Math.min(1, ms / total)
      const seen = (from: number, to: number) => [{ opacity: 0 }, { opacity: 0, offset: at(from) }, { opacity: 1, offset: at(from + 160) }, { opacity: 1, offset: at(to) }, { opacity: 0, offset: at(to + 160) }, { opacity: 0 }]
      const size = still ? [] : [{ transform: 'scale(0) rotate(-40deg)', easing: 'cubic-bezier(.6,0,.2,1)' }, { transform: 'scale(26)', offset: at(650) }, { transform: 'scale(26)', offset: at(total - 700), easing: 'cubic-bezier(.6,0,.2,1)' }, { transform: 'scale(0) rotate(40deg)' }]
      flood.animate(size.length ? size : [{ transform: 'scale(26)' }, { transform: 'scale(26)' }], { duration: total })
      plus.animate(seen(380, 520 + first), { duration: total })
      name.animate(seen(620 + first, total - 620), { duration: total })
      if (!still) {
        $('b', plus).animate([{ transform: 'scale(.4)' }, { transform: 'scale(1.08)', offset: 0.7 }, { transform: 'none' }], { duration: 520, delay: 380, fill: 'backwards', easing: 'ease-out' })
        $('b', name).animate([{ transform: 'translateY(45%)' }, { transform: 'none' }], { duration: 700, delay: 620 + first, fill: 'backwards', easing: 'cubic-bezier(.2,.9,.2,1)' })
      }
      clock.at(total - 450, () => { numbers[who.kind].set(n); put(box, '.goal', toGo(who.kind, n)) })
      return total + 900
    },
    show(next) {
      quiet()
      counts = { ...next }
      for (const kind of ['star', 'user'] as const) { numbers[kind].set(counts[kind]); put(halves[kind], '.goal', toGo(kind, counts[kind])) }
    },
    extra(n) {
      const tall = el.clientHeight > el.clientWidth
      const extras = [
        // The colours change places and come back.
        () => { el.setAttribute('data-swapped', ''); clock.at(4200, () => el.removeAttribute('data-swapped')); return 5400 },
        () => { numbers.star.spin(); numbers.user.spin(1700); return 2600 },
        // A ball bounces through, and the digits jump as it passes.
        () => {
          const ball = $('.ball', el), h = el.clientHeight * 0.52, hops = 5
          const steps: Keyframe[] = []
          for (let i = 0; i <= hops * 8; i++) {
            const k = i / (hops * 8), up = Math.abs(Math.sin(k * hops * Math.PI)) * h * (1 - k * 0.35)
            steps.push({ transform: `translate(${(k * 1.2 - 0.1) * el.clientWidth}px, ${-up}px)`, easing: 'linear' })
          }
          ball.animate(steps, { duration: 4600 })
          clock.at(700, () => numbers.star.hop())
          clock.at(tall ? 1500 : 2500, () => numbers.user.hop())
          return 5000
        },
        () => { for (let i = 0; i < 3; i++) clock.at(i * 900, () => { numbers.star.hop(); clock.at(340, () => numbers.user.hop()) }); return 3600 },
      ]
      return extras[n % extras.length]()
    },
    stop() { quiet(); watch.disconnect(); el.remove() },
  }
}
