// The live screen's remote, /live/remote/, for a phone: add the people who
// registered on paper, choose what the screen does. Admins only; no page links here.
import './styles/base.css'
import './styles/remote.css'
import './lib/shell'
import { AccountError, openAccounts, type Accounts } from './auth/accounts'
import { $, $$ } from './lib/canvas'
import { markSvg } from './lib/mark'

interface Settings { themes: string[]; themeSeconds: number; idleSeconds: number; nameSeconds: number }
interface Entry { id: string; kind: 'star' | 'user'; name: string | null }
interface State { settings: Settings; entries: { stars: number; users: number; latest: Entry[] }; users: number; starsFromServer: boolean; added?: string }

const THEMES: [string, string][] = [['flip', 'Flip-dot'], ['poster', 'Poster'], ['loop', 'Loop'], ['bench', 'Bench'], ['tanks', 'Tanks']]
const words = (s: number) => (s < 60 ? `${s} seconds` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : s === 60 ? '1 minute' : `${s / 60} minutes`)
/** Sliders move over useful steps, not over every second. */
const STEPS = {
  themeSeconds: { list: [0, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1800, 3600], title: 'Change the design every', off: 'Never, stay on one' },
  idleSeconds: { list: [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600], title: 'Play an extra animation after', off: 'Never' },
  nameSeconds: { list: [3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 45, 60], title: 'Keep a new name large for', off: '' },
} as const
type Slider = keyof typeof STEPS

const PAGE = `
<header><span class="mark-box">${markSvg(46)}</span><h1>Live remote</h1><a href="/live/" target="_blank" rel="noopener">Open the screen</a></header>
<section class="add">
  <label for="name">Name <small>first name is enough</small></label>
  <input class="text" id="name" maxlength="24" autocomplete="off" autocapitalize="words" enterkeyhint="done" />
  <div class="two"><button type="button" data-add="star">+ Star</button><button type="button" data-add="user">+ User</button></div>
  <p id="said" role="status"></p>
</section>
<section>
  <h2>Added by you</h2>
  <p id="added"></p>
  <ul class="entries" id="latest"></ul>
  <button type="button" class="btn block" id="clear">Remove all of them</button>
</section>
<section>
  <h2>Designs</h2>
  <p>Tick the ones that take turns. Show puts one on the screen now.</p>
  <ul class="designs">${THEMES.map(([id, name]) => `<li><label><input type="checkbox" data-theme="${id}" />${name}</label><button type="button" class="btn" data-now="${id}">Show</button></li>`).join('')}</ul>
</section>
<section class="times">
  ${Object.entries(STEPS).map(([id, s]) => `<label for="${id}">${s.title}<output for="${id}"></output></label><input type="range" id="${id}" min="0" max="${s.list.length - 1}" step="1" />`).join('')}
  <button type="button" class="btn block" data-now="extra">Play an extra animation now</button>
</section>
<p class="fine" id="about"></p>`

const main = $('#main')
let accounts: Accounts
let state: State

function show(next: State) {
  state = next
  const { settings: s, entries } = state, some = entries.stars + entries.users > 0
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  $('#added').textContent = some ? `${count(entries.users, 'person', 'people')} and ${count(entries.stars, 'star', 'stars')}. They count on the screen with everyone else.` : 'Nobody yet.'
  $('#clear').hidden = !some
  $('#latest').replaceChildren(...entries.latest.map((entry) => {
    const item = document.createElement('li'), name = document.createElement('span'), undo = document.createElement('button')
    item.dataset.kind = entry.kind
    name.textContent = entry.name ?? 'No name'
    undo.type = 'button'
    undo.className = 'btn'
    undo.textContent = 'Remove'
    undo.setAttribute('aria-label', `Remove ${entry.name ?? 'the entry without a name'}`)
    undo.addEventListener('click', () => { undo.disabled = true; send('live/entries/remove', { id: entry.id }, () => tell(`${entry.name ?? 'The entry'} was removed.`)) })
    item.append(name, undo)
    return item
  }))
  for (const box of $$<HTMLInputElement>('[data-theme]')) {
    box.checked = s.themes.includes(box.dataset.theme!)
    // One design always stays.
    box.disabled = box.checked && s.themes.length === 1
  }
  for (const id of Object.keys(STEPS) as Slider[]) {
    const { list } = STEPS[id], slider = $<HTMLInputElement>(`#${id}`)
    if (document.activeElement !== slider || !slider.matches(':active')) slider.value = String(list.reduce((best: number, v, i) => (Math.abs(v - s[id]) < Math.abs(list[best] - s[id]) ? i : best), 0))
    said(id)
  }
  $('#about').textContent = `${state.users} ${state.users === 1 ? 'person has' : 'people have'} an account. ${state.starsFromServer ? 'Stars are checked every 10 seconds.' : 'Stars are counted about once a minute, without names, until the server has a GitHub token.'} Changes reach the screen in a few seconds.`
}
const valueOf = (id: Slider) => STEPS[id].list[Number($<HTMLInputElement>(`#${id}`).value)]
function said(id: Slider) {
  const v = valueOf(id), text = v ? words(v) : STEPS[id].off
  $(`output[for="${id}"]`).textContent = text
  $(`#${id}`).setAttribute('aria-valuetext', text)
}

const tell = (text: string) => { $('#said').textContent = text }
async function send(path: string, body: object, then?: (s: State) => void) {
  try { const next = await accounts.admin<State>(path, body); show(next); then?.(next) } catch (e) {
    if (e instanceof AccountError && e.code === 'signed-out') return signIn()
    show(state)
    tell(e instanceof AccountError ? e.message : 'That did not work. Try again.')
    if (!(e instanceof AccountError)) console.error(e)
  }
}
const signIn = () => location.replace('/account/?next=remote')

function wire() {
  main.innerHTML = PAGE
  const name = $<HTMLInputElement>('#name')
  for (const b of $$<HTMLButtonElement>('[data-add]')) {
    b.addEventListener('click', () => {
      const kind = b.dataset.add!
      navigator.vibrate?.(15)
      b.animate([{ transform: 'none' }, { transform: 'scale(.95)' }, { transform: 'none' }], { duration: 220 })
      const typed = name.value
      name.value = ''
      send('live/entries', { kind, name: typed }, s => tell(`${s.added || 'Someone new'} ${kind === 'star' ? 'starred' : 'joined'}. On the screen in a few seconds.`))
    })
  }
  // Two taps, so a pocket cannot do it.
  const clear = $<HTMLButtonElement>('#clear')
  let sure = 0
  clear.addEventListener('click', () => {
    clearTimeout(sure)
    if (clear.dataset.sure) { delete clear.dataset.sure; clear.textContent = 'Remove all of them'; send('live/entries/remove', { all: true }, () => tell('All of them were removed.')); return }
    clear.dataset.sure = '1'
    clear.textContent = 'Tap again to remove all of them'
    sure = window.setTimeout(() => { delete clear.dataset.sure; clear.textContent = 'Remove all of them' }, 3000)
  })
  for (const box of $$<HTMLInputElement>('[data-theme]')) box.addEventListener('change', () => send('live', { themes: THEMES.map(([id]) => id).filter(id => $<HTMLInputElement>(`[data-theme="${id}"]`).checked) }))
  for (const b of $$('[data-now]')) b.addEventListener('click', () => send('live', { now: b.dataset.now }, () => { b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 900) }))
  for (const id of Object.keys(STEPS) as Slider[]) {
    const slider = $<HTMLInputElement>(`#${id}`)
    slider.addEventListener('input', () => said(id))
    slider.addEventListener('change', () => send('live', { [id]: valueOf(id) }))
  }
}

async function start() {
  try {
    accounts = await openAccounts()
    if (!await accounts.current()) return signIn()
    const first = await accounts.admin<State>('live')
    wire()
    show(first)
  } catch (e) {
    if (e instanceof AccountError && e.code === 'signed-out') return signIn()
    const p = document.createElement('p')
    p.className = 'wait'
    p.textContent = e instanceof AccountError && e.code === 'not-allowed' ? 'This page is for Impulse admins. Your account is not one.' : e instanceof AccountError ? e.message : 'Something went wrong. Load the page again.'
    main.replaceChildren(p)
    if (!(e instanceof AccountError)) console.error(e)
  }
}
start()
