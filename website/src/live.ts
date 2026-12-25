// The live screen, /live/: stars and people as they come, with their names, on
// a tablet that stays on. No page links here. What it shows and how it behaves
// comes from /v1/live every second; the remote (/live/remote/) sets it.
import './styles/base.css'
import './styles/live.css'
import './lib/shell'
import { $ } from './lib/canvas'
import { REPO } from './lib/release'
import { bench } from './live/bench'
import { flip } from './live/flip'
import { isGoal, still, type Counts, type Kind, type MakeTheme, type Theme } from './live/kit'
import { loop } from './live/loop'
import { poster } from './live/poster'
import { tanks } from './live/tanks'

const THEMES: Record<string, MakeTheme> = { flip, poster, loop, bench, tanks }
interface Person { id: string; name: string | null; at: string }
interface Side { count: number; recent: Person[] }
/** `known`: GitHub tells the server about every star, with its name. `ask`: read the public number here as well. */
interface Stars extends Side { known: boolean; ask: boolean }
interface Answer { stars: Stars; users: Side; settings: { themes: string[]; themeSeconds: number; idleSeconds: number; nameSeconds: number }; now: { show: string; id: string } | null }
interface Waiting extends Person { kind: Kind }

const ASK_MS = 1000
/** After an hour with nobody new, a forgotten screen asks less often: the host counts every question. */
const REST_MS = 4000
const REST_AFTER_MS = 60 * 60_000
/** GitHub allows 60 questions an hour without a key, for everyone on the same network together. */
const GITHUB_MS = 65_000
const GITHUB_CHECK_MS = 5 * 60_000
/** When others wait, a name gives way after this long. */
const TURN_MS = 4500
/** Someone who came longer ago than this is counted, not announced: the screen was off. */
const NEWS_MS = 5 * 60_000
const STRIP = 14

const stage = $('#stage'), strip = $('#names'), badge = $('#badge'), curtain = $<HTMLCanvasElement>('#curtain')
let answer: Answer | null = null
let github: Side | null = null
let real: Counts = { star: 0, user: 0 }
let queue: Waiting[] = []
const seen = new Set<string>()
let theme: Theme | null = null
let playing = ''
let changing = false
let since = 0, quietSince = 0, busyUntil = 0, turnUntil = 0, newsAt = performance.now(), extraUntil = 0, extras = 0, doneNow = ''

/* ── What is new ── */

/** The public number, straight from GitHub. Who gave the stars stays unknown, and it can be a minute old. */
async function askGitHub() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    const count: number = (await res.json()).stargazers_count
    const before = github
    // When the server hears from GitHub, names come from there; this only corrects the number.
    const more = before && !answer?.stars.known ? Math.min(8, Math.max(0, count - before.count)) : 0
    const at = new Date().toISOString()
    github = { count, recent: [...Array.from({ length: more }, (_, i) => ({ id: `star-${count - i}-${at}`, name: null, at })), ...before?.recent ?? []].slice(0, 8) }
  } catch (e) { console.warn('GitHub did not answer', e) }
}
let nextGitHub = 0
let missed = 0
async function ask() {
  try {
    const res = await fetch('/v1/live', { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(String(res.status))
    answer = await res.json() as Answer
    missed = 0
    const { ask, known } = answer.stars
    // GitHub just spoke to the server: what was read here before is older.
    if (!ask) { github = null; nextGitHub = 0 }
    // Nobody waits for GitHub, except the very first picture.
    else if (performance.now() >= nextGitHub) {
      nextGitHub = performance.now() + (known ? GITHUB_CHECK_MS : GITHUB_MS)
      const read = askGitHub().then(() => { if (theme) take() })
      if (!theme && !known) await read
    }
    take()
  } catch { missed++ }
  state()
}
function state() {
  const words = missed > 2 ? 'Reconnecting' : 'Live'
  if (badge.textContent !== words) badge.textContent = words
  badge.dataset.state = missed > 2 ? 'off' : 'live'
}

/** The stars as they are known best. */
function stars(): Side {
  const s = answer!.stars
  return s.ask && github ? { count: github.count, recent: s.known ? s.recent : github.recent } : s
}

/** Works out who came since the last answer. */
function take() {
  if (!answer) return
  const { users } = answer
  const all = stars()
  real = { star: all.count, user: users.count }
  const people: Waiting[] = [...all.recent.map(p => ({ ...p, kind: 'star' as const })), ...users.recent.map(p => ({ ...p, kind: 'user' as const }))]
  const first = !theme
  for (const p of people.filter(p => !seen.has(p.id)).sort((a, b) => a.at.localeCompare(b.at))) {
    seen.add(p.id)
    if (!first && Date.now() - Date.parse(p.at) < NEWS_MS) { queue.push(p); newsAt = performance.now() }
  }
  // A paper entry taken back on the remote is no longer waiting either.
  queue = queue.filter(q => people.some(p => p.id === q.id) || !q.id.startsWith('paper-'))
  names(people)
  if (first) go(answer.settings.themes[0])
  else if (!queue.length && performance.now() > busyUntil) settle()
}

/** The numbers as they stand once everyone still waiting has had their turn. */
const standing = (): Counts => ({ star: real.star - queue.filter(q => q.kind === 'star').length, user: real.user - queue.filter(q => q.kind === 'user').length })
let shown: Counts = { star: -1, user: -1 }
function settle() {
  const now = standing()
  if (now.star === shown.star && now.user === shown.user) return
  shown = now
  theme?.show(now)
}

/* ── The names along the bottom: at once, also of those whose turn is still to come ── */

function names(people: Waiting[]) {
  const list = people.filter(p => p.name).sort((a, b) => b.at.localeCompare(a.at)).slice(0, STRIP)
  $('#invite').hidden = list.length > 0
  const old = new Map([...strip.children].map(c => [(c as HTMLElement).dataset.id!, c as HTMLElement]))
  strip.replaceChildren(...list.map((p) => {
    const kept = old.get(p.id)
    if (kept) { kept.textContent = p.name; return kept }
    const item = document.createElement('li')
    item.dataset.id = p.id
    item.dataset.kind = p.kind
    item.textContent = p.name
    if (!still && old.size) item.animate([{ opacity: 0, transform: 'translateX(-30px) scale(.9)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: 'cubic-bezier(.2,.9,.2,1)' })
    return item
  }))
}

/* ── Changing designs: a curtain of discs closes, and opens on the next one ── */

function draw(closed: number) {
  const x = curtain.getContext('2d')!, dpr = Math.min(devicePixelRatio || 1, 2), w = curtain.clientWidth, h = curtain.clientHeight
  if (curtain.width !== Math.round(w * dpr)) { curtain.width = Math.round(w * dpr); curtain.height = Math.round(h * dpr) }
  x.setTransform(dpr, 0, 0, dpr, 0, 0)
  x.clearRect(0, 0, w, h)
  const pitch = Math.max(w, h) / 22
  x.fillStyle = '#96c6f6'
  x.beginPath()
  for (let j = 0; j * pitch < h + pitch; j++) for (let i = 0; i * pitch < w + pitch; i++) {
    // Each disc starts a little later towards the bottom right.
    const late = (i * pitch / w + j * pitch / h) / 2 * 0.55
    const r = Math.max(0, Math.min(1, (closed - late) / 0.45)) * pitch * 0.76
    if (r > 0.3) { x.moveTo(i * pitch + r, j * pitch); x.arc(i * pitch, j * pitch, r, 0, 7) }
  }
  x.fill()
}
const sweep = (from: number, to: number, ms: number) => new Promise<void>((done) => {
  const began = performance.now()
  const frame = (now: number) => {
    const k = Math.min(1, (now - began) / ms)
    draw(from + (to - from) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2))
    if (k < 1) requestAnimationFrame(frame); else done()
  }
  requestAnimationFrame(frame)
})
async function go(name: string) {
  if (changing || !THEMES[name]) return
  changing = true
  const opening = !theme
  if (!opening && !still) await sweep(0, 1, 650)
  theme?.stop()
  stage.replaceChildren()
  shown = standing()
  theme = THEMES[name](stage, shown)
  playing = name
  document.documentElement.dataset.theme = name
  if (!opening && !still) { await new Promise(r => setTimeout(r, 120)); await sweep(1, 0, 650) }
  draw(0)
  since = quietSince = performance.now()
  extraUntil = busyUntil = turnUntil = 0
  changing = false
}

/* ── The clock: whoever waits first, then wishes from the remote, then time ── */

function tick() {
  if (!theme || !answer || changing) return
  const now = performance.now(), { themes, themeSeconds, idleSeconds, nameSeconds } = answer.settings
  if (queue.length && (now > busyUntil || now > turnUntil || now < extraUntil)) {
    const next = queue.shift()!
    // Someone else is still large: finish their numbers before the next one starts.
    if (now < busyUntil && now > extraUntil) theme.show(shown)
    const before = shown[next.kind]
    shown = standing()
    const goal = shown[next.kind] > before && isGoal(shown[next.kind])
    busyUntil = now + theme.arrive({ kind: next.kind, name: next.name ?? '', goal, hold: nameSeconds * 1000 }, shown)
    // A round number is celebrated to the end.
    turnUntil = goal ? busyUntil : now + TURN_MS
    extraUntil = 0
    quietSince = busyUntil
    return
  }
  const wish = answer.now
  if (wish && wish.id !== doneNow) {
    const fresh = Date.now() - Number(wish.id) < 60_000
    doneNow = wish.id
    if (fresh && wish.show !== 'extra') { go(wish.show); return }
    if (fresh) { busyUntil = 0; quietSince = -Infinity }
  }
  if (now < busyUntil) return
  settle()
  if (!themes.includes(playing) || (themeSeconds && themes.length > 1 && now - since > themeSeconds * 1000)) {
    go(themes[(themes.indexOf(playing) + 1) % themes.length])
    return
  }
  if (!still && (idleSeconds || quietSince === -Infinity) && now - quietSince > idleSeconds * 1000) {
    busyUntil = extraUntil = turnUntil = quietSince = now + theme.extra(extras++)
  }
}

/* ── A screen that stays on ── */

let lock: WakeLockSentinel | null = null
async function stayOn() { try { if (!document.hidden && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null }) } } catch { /* the tablet decides */ } }
document.addEventListener('visibilitychange', stayOn)
// One tap fills the screen, another leaves it.
$('#screen').addEventListener('click', () => { stayOn(); (document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.())?.catch(() => {}) })
let hide = 0
addEventListener('pointermove', () => { document.body.classList.remove('still'); clearTimeout(hide); hide = window.setTimeout(() => document.body.classList.add('still'), 2500) })

async function run() { for (;;) { if (!document.hidden) await ask(); await new Promise(r => setTimeout(r, performance.now() - newsAt > REST_AFTER_MS ? REST_MS : ASK_MS)) } }
document.fonts.load('800 40px "Schibsted Grotesk Variable"').finally(() => { stayOn(); run(); setInterval(tick, 200) })
