// What we ask while someone signs up: a few words for us. Signing up leaves the
// page, so the answers wait in the browser and are sent with the account on
// /account/, together with the first name for the live screen.
import type { Accounts } from '../auth/accounts'
import { keep, recall } from '../lib/shell'
import { suggest } from './suggest'

const KEY = 'impulse-welcome'
const DAY = 86_400_000
/** Are these their own words, ours, or ours after a change? Kept, so nobody mistakes one for the other. */
type Origin = 'own' | 'suggested' | 'edited'
interface Welcome { at: number; message: string; topics: string[]; origin: Origin }

export const ABOUT = ['Student', 'Teacher', 'Maker', 'Engineer', 'Just curious']
export const WANTS = ['Learn Arduino', 'Build a project', 'Test without parts', 'Fix my code', 'Teach a class']

const chips = (name: string, list: string[]) => `<div class="chips" role="group" aria-label="${name}">${list.map(t => `<button type="button" aria-pressed="false" data-topic="${t}">${t}</button>`).join('')}</div>`
const FORM = `
<h2>Tell us a little <small>optional</small></h2>
<p class="ask">I am a</p>${chips('I am a', ABOUT)}
<p class="ask">I want to</p>${chips('I want to', WANTS)}
<div class="words">
  <textarea class="text" id="words" maxlength="600" rows="4" aria-label="Your feedback" placeholder="What do you like so far? What should we add?"></textarea>
  <button type="button" class="btn" data-write><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4.5-1L19 8.5 15.5 5 5 15.5z M13.5 7l3.5 3.5"/></svg><span>Write it for me</span></button>
</div>`

/** The questions, inside `host`. `read()` gives the answers as they are now. */
export function mountFeedback(host: HTMLElement, changed: () => void = () => {}) {
  host.innerHTML = FORM
  const text = host.querySelector('textarea')!
  let written = ''
  const topics = () => [...host.querySelectorAll<HTMLElement>('[aria-pressed="true"]')].map(b => b.dataset.topic!)
  const read = () => {
    const message = text.value.trim()
    const origin: Origin = !written ? 'own' : message === written ? 'suggested' : 'edited'
    return { message, topics: topics(), origin }
  }
  host.addEventListener('click', (e) => {
    const b = (e.target as Element).closest('button')
    if (b?.dataset.topic) {
      const on = b.getAttribute('aria-pressed') !== 'true'
      // One answer to "I am a", any number to "I want to".
      if (on && ABOUT.includes(b.dataset.topic)) for (const other of b.parentElement!.children) other.setAttribute('aria-pressed', 'false')
      b.setAttribute('aria-pressed', String(on))
    } else if (b?.hasAttribute('data-write')) {
      written = suggest(topics())
      text.value = written
      b.querySelector('span')!.textContent = 'Write another'
      text.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260 })
    } else return
    changed()
  })
  text.addEventListener('input', () => { if (!text.value.trim()) written = ''; changed() })
  return {
    read,
    fill(w: Pick<Welcome, 'message' | 'topics' | 'origin'>) {
      text.value = w.message
      written = w.origin === 'suggested' ? w.message : w.origin === 'edited' ? '\u0000' : ''
      for (const b of host.querySelectorAll<HTMLElement>('[data-topic]')) b.setAttribute('aria-pressed', String(w.topics.includes(b.dataset.topic!)))
    },
  }
}

export const keepWelcome = (w: Omit<Welcome, 'at'>) => keep('local', KEY, JSON.stringify({ ...w, at: Date.now() }))
export function keptWelcome(): Welcome | null {
  try {
    const w = JSON.parse(recall('local', KEY) ?? 'null') as Welcome | null
    return w && Date.now() - w.at < DAY ? w : null
  } catch { return null }
}

/** Sends what is waiting, if anything. The name goes first: the live screen waits a moment for it. The sign-up card says that it shows. */
export async function sendWelcome(accounts: Accounts) {
  const w = keptWelcome()
  if (!w) return
  try {
    await accounts.api('live-name', { show: true, first: true })
    const topics = w.topics ?? []
    // Answers without words still say something.
    const message = w.message || (topics.length ? topics.join(', ') : '')
    if (message) await accounts.api('feedback', { message, topics, origin: w.message ? w.origin : 'own', source: 'sign-up' })
    keep('local', KEY, null)
  } catch (e) { console.warn('What you told us will be sent next time', e) }
}
