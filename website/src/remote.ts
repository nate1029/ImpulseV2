// The live screen's remote, /live/remote/, for a phone: add the people who
// registered on paper, see everyone who registered, choose what the screen does. Admins only; no page links here.
import './styles/base.css'
import './styles/remote.css'
import './lib/shell'
import { AccountError, openAccounts, type Accounts } from './auth/accounts'
import { $, $$ } from './lib/canvas'
import { markSvg } from './lib/mark'
import { REPO } from './lib/release'

interface Settings { themes: string[]; themeSeconds: number; idleSeconds: number; nameSeconds: number }
interface Person { id: string; source: 'paper' | 'account'; name: string; contact: string; message: string; at: string; done: boolean }
interface List { total: number; people: Person[] }
interface State { settings: Settings; paper: number; accounts: number; github: { heard: string | null; secret: string }; added?: string }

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
<nav aria-label="Remote">${[['add', 'Add'], ['people', 'People'], ['screen', 'Screen']].map(([id, name]) => `<button type="button" data-tab="${id}" aria-pressed="false">${name}</button>`).join('')}</nav>
<div data-part="add">
  <form class="add" id="add">
    <p>For people who register on paper.</p>
    <label for="name">Name <small>the screen shows the first name</small></label>
    <input class="text" id="name" maxlength="60" autocomplete="off" autocapitalize="words" enterkeyhint="done" />
    <label for="contact">Contact <small>optional, only admins see it</small></label>
    <input class="text" id="contact" maxlength="120" autocomplete="off" autocapitalize="none" />
    <label for="message">What they wrote <small>optional, only admins see it</small></label>
    <textarea class="text" id="message" maxlength="1000" rows="3"></textarea>
    <button type="submit" class="plus">+ Add person</button>
    <p id="said" role="status"></p>
  </form>
</div>
<div data-part="people">
  <section>
    <p id="count" role="status"></p>
    <input class="text" id="find" type="search" maxlength="100" placeholder="Search a name or contact" aria-label="Search a name or contact" autocomplete="off" />
    <div class="filters">
      <select class="text" id="from" aria-label="Who to show"><option value="">Everyone</option><option value="paper">On paper</option><option value="account">With an account</option></select>
      <label><input type="checkbox" id="left" />Only not done</label>
    </div>
    <ul class="people" id="people"></ul>
    <button type="button" class="btn block" id="more" hidden>Show more</button>
    <button type="button" class="btn block" id="save">Download the list</button>
  </section>
</div>
<div data-part="screen">
<section>
  <h2>Designs</h2>
  <p>Tick the ones that take turns. Show puts one on the screen now.</p>
  <ul class="designs">${THEMES.map(([id, name]) => `<li><label><input type="checkbox" data-theme="${id}" />${name}</label><button type="button" class="btn" data-now="${id}">Show</button></li>`).join('')}</ul>
</section>
<section class="times">
  ${Object.entries(STEPS).map(([id, s]) => `<label for="${id}">${s.title}<output for="${id}"></output></label><input type="range" id="${id}" min="0" max="${s.list.length - 1}" step="1" />`).join('')}
  <button type="button" class="btn block" data-now="extra">Play an extra animation now</button>
</section>
<section class="github">
  <h2>Stars from GitHub</h2>
  <p id="heard"></p>
  <details id="connect">
    <summary>How to connect</summary>
    <ol>
      <li>The owner of the repository opens <a href="https://github.com/${REPO}/settings/hooks/new" target="_blank" rel="noopener">its new webhook page</a>.</li>
      <li>Payload URL: <button type="button" class="btn" data-copy="address">Copy the address</button></li>
      <li>Content type: application/json</li>
      <li>Secret: <button type="button" class="btn" data-copy="secret">Copy the secret</button></li>
      <li>Choose "Let me select individual events", tick <b>Stars</b>, untick Pushes, then Add webhook.</li>
    </ol>
  </details>
</section>
<p class="fine" id="about"></p>
</div>`

const main = $('#main')
let accounts: Accounts
let state: State

function show(next: State) {
  state = next
  const { settings: s } = state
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
  $('#about').textContent = `On the screen: ${state.accounts} with an account and ${state.paper} on paper. Changes reach the screen in about a second.`
  const { heard } = state.github
  $('#heard').textContent = heard ? `Connected. A new star shows at once, with its name. GitHub last called on ${when(heard)}.` : 'Not connected yet. New stars are only counted, without names, and can take two minutes.'
  $<HTMLDetailsElement>('#connect').open = !heard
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
  const tab = (id: string) => {
    for (const part of $$('[data-part]')) part.hidden = part.dataset.part !== id
    for (const b of $$('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === id))
    if (id === 'people') list()
  }
  for (const b of $$('[data-tab]')) b.addEventListener('click', () => tab(b.dataset.tab!))
  tab('add')

  const form = $<HTMLFormElement>('#add'), button = $<HTMLButtonElement>('.plus')
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    navigator.vibrate?.(15)
    button.disabled = true
    const [name, contact, message] = ['#name', '#contact', '#message'].map(id => $<HTMLInputElement>(id).value)
    // What was typed stays until it is saved.
    await send('live/paper', { name, contact, message }, (s) => { form.reset(); tell(`${s.added || 'Someone new'} was added. On the screen now.`) })
    button.disabled = false
  })
  wirePeople()
  for (const box of $$<HTMLInputElement>('[data-theme]')) box.addEventListener('change', () => send('live', { themes: THEMES.map(([id]) => id).filter(id => $<HTMLInputElement>(`[data-theme="${id}"]`).checked) }))
  for (const b of $$('[data-now]')) b.addEventListener('click', () => send('live', { now: b.dataset.now }, () => { b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 900) }))
  for (const b of $$('[data-copy]')) {
    const says = b.textContent
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy === 'secret' ? state.github.secret : `${location.origin}/v1/live/github`); b.textContent = 'Copied' } catch { b.textContent = 'Copying did not work' }
      setTimeout(() => { b.textContent = says }, 1500)
    })
  }
  for (const id of Object.keys(STEPS) as Slider[]) {
    const slider = $<HTMLInputElement>(`#${id}`)
    slider.addEventListener('input', () => said(id))
    slider.addEventListener('change', () => send('live', { [id]: valueOf(id) }))
  }
}

/* ── Everyone who registered ── */

let page = 0
let asked = 0
const query = (n: number) => new URLSearchParams({ q: $<HTMLInputElement>('#find').value, from: $<HTMLSelectElement>('#from').value, left: $<HTMLInputElement>('#left').checked ? '1' : '', page: String(n) })
async function list(more = false) {
  const mine = ++asked
  page = more ? page + 1 : 0
  try {
    const { total, people } = await accounts.admin<List>(`live/people?${query(page)}`)
    // A slower, older answer must not replace a newer one.
    if (mine !== asked) return
    const rows = people.map(row)
    if (more) $('#people').append(...rows); else $('#people').replaceChildren(...rows)
    const shown = $('#people').children.length
    $('#count').textContent = more || total ? `${more ? shown : total} ${total === 1 ? 'person' : 'people'}${more ? ' shown' : ''}` : 'Nobody here yet.'
    $('#more').hidden = people.length < 50
  } catch (e) { trouble(e) }
}
const trouble = (e: unknown) => {
  if (e instanceof AccountError && e.code === 'signed-out') return signIn()
  $('#count').textContent = e instanceof AccountError ? e.message : 'That did not work. Try again.'
}
const when = (at: string) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** One person. Everything people wrote is set as text. */
function row(p: Person) {
  const item = document.createElement('li'), name = p.name || 'No name'
  const add = (tag: string, text: string, className = '') => { const el = document.createElement(tag); el.textContent = text; el.className = className; return el }
  const about = document.createElement('div')
  about.append(add('strong', name), add('small', `${p.source === 'paper' ? 'On paper' : 'Account'}, ${when(p.at)}`))
  if (p.contact) about.append(add('span', p.contact))
  if (p.message) about.append(add('q', p.message))
  const done = document.createElement('label'), box = document.createElement('input')
  box.type = 'checkbox'
  box.checked = p.done
  box.setAttribute('aria-label', `Done: ${name}`)
  box.addEventListener('change', async () => {
    try { await accounts.admin('live/people/done', { id: p.id, done: box.checked }) } catch (e) { box.checked = !box.checked; trouble(e) }
  })
  done.append(box, 'Done')
  item.append(about, done)
  if (p.source === 'paper') {
    // Two taps, so a pocket cannot do it.
    const remove = add('button', 'Remove', 'remove') as HTMLButtonElement
    remove.type = 'button'
    let sure = 0
    remove.addEventListener('click', async () => {
      clearTimeout(sure)
      if (!remove.dataset.sure) {
        remove.dataset.sure = '1'
        remove.textContent = `Tap again to remove ${name}`
        sure = window.setTimeout(() => { delete remove.dataset.sure; remove.textContent = 'Remove' }, 3000)
        return
      }
      try { show(await accounts.admin<State>('live/paper/remove', { id: p.id })); await list() } catch (e) { trouble(e) }
    })
    about.append(remove)
  }
  return item
}
/** The list as a spreadsheet, as it is filtered now. A cell that starts like a formula gets a quote, so it stays text. */
async function download() {
  const all: Person[] = []
  for (let n = 0; ; n++) {
    const { people } = await accounts.admin<List>(`live/people?${query(n)}`)
    all.push(...people)
    if (people.length < 50) break
  }
  const cell = (v: string) => `"${v.replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`
  const lines = [['Name', 'Contact', 'What they wrote', 'Registered', 'When', 'Done'], ...all.map(p => [p.name, p.contact, p.message, p.source === 'paper' ? 'On paper' : 'Account', when(p.at), p.done ? 'Yes' : ''])]
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff', lines.map(l => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }))
  a.download = 'impulse-people.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}
function wirePeople() {
  let typing = 0
  $('#find').addEventListener('input', () => { clearTimeout(typing); typing = window.setTimeout(() => list(), 250) })
  for (const id of ['#from', '#left']) $(id).addEventListener('change', () => list())
  $('#more').addEventListener('click', () => list(true))
  $('#save').addEventListener('click', () => download().catch(trouble))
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
