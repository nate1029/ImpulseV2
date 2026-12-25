// The way in: one card with two buttons, in a dialog or on the account page.
// Signing up and signing in are the same thing; only the words differ.
import { keepWelcome, keptWelcome, mountFeedback } from '../kit/welcome'
import { lap, markSvg } from '../lib/mark'
import { AccountError, openAccounts, type Provider } from './accounts'

export type Way = 'sign-up' | 'sign-in'
export interface AuthView { show(way: Way, problem?: string): void }

const GOOGLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.16 3.57-8.8z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.87-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.27v3.11A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.57.38-2.29V6.6H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.4l4-3.11z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.6l4 3.11C6.22 6.86 8.87 4.75 12 4.75z"/></svg>'
const GITHUB = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .3a12 12 0 0 0-3.8 23.38c.6.12.83-.26.83-.57v-2.03c-3.34.73-4.04-1.6-4.04-1.6-.55-1.4-1.34-1.77-1.34-1.77-1.09-.74.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5 1 .1-.78.42-1.31.76-1.6-2.67-.31-5.47-1.34-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.3-.54-1.52.12-3.18 0 0 1-.32 3.3 1.23a11.5 11.5 0 0 1 6 0C17.3 4.97 18.3 5.3 18.3 5.3c.66 1.66.25 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.6-2.8 5.62-5.48 5.92.43.37.82 1.1.82 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 .3"/></svg>'
const CLOSE = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'

const HTML = `
<section class="card">
  <button type="button" class="icon-btn card-close" data-close aria-label="Close">${CLOSE}</button>
  <div class="card-way">
  <div class="card-mark">${markSvg(40)}</div>
  <div class="card-in">
    <h1 tabindex="-1" data-title></h1>
    <p class="sub" data-sub></p>
    <div class="ways">
      <button type="button" class="btn block tall" data-provider="google">${GOOGLE}Continue with Google</button>
      <button type="button" class="btn block tall" data-provider="github">${GITHUB}Continue with GitHub</button>
    </div>
    <p class="error" role="alert" hidden></p>
    <p class="links"><span data-swap></span></p>
    <label class="agree" data-up><input type="checkbox" id="show-name" /><span>Show my first name on Impulse’s live screen when I join</span></label>
    <p class="fine">We never see your password. <a href="/privacy/">Privacy</a></p>
  </div>
  </div>
  <form class="card-tell" data-up></form>
</section>`

export function mountAuth(host: HTMLElement, { close }: { close?: () => void } = {}): AuthView {
  host.innerHTML = HTML
  const $ = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel)!
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('[data-provider]')]
  const error = $('.error')
  const fail = (message = '') => { error.textContent = message; error.hidden = !message }
  $('[data-close]').hidden = !close

  // The questions are only for people who are signing up, and never in the way of it.
  const agree = $<HTMLInputElement>('#show-name')
  const tell = $<HTMLFormElement>('.card-tell')
  const save = () => { const said = feedback.read(); if (agree.checked || said.message || said.topics.length || keptWelcome()) keepWelcome({ show: agree.checked, ...said }) }
  const feedback = mountFeedback(tell, save)
  const before = keptWelcome()
  if (before) { agree.checked = before.show; feedback.fill(before) }
  agree.addEventListener('change', save)
  tell.addEventListener('submit', e => e.preventDefault())

  function show(way: Way, problem?: string) {
    const up = way === 'sign-up'
    $('.card').classList.toggle('wide', up)
    for (const part of host.querySelectorAll<HTMLElement>('[data-up]')) part.hidden = !up
    $('[data-title]').textContent = up ? 'Create your account' : 'Welcome back'
    $('[data-sub]').textContent = up ? 'It’s free. Next, you can download Impulse.' : 'Sign in to get your downloads and credits.'
    $('[data-swap]').innerHTML = up
      ? 'Have an account? <button type="button" class="link" data-way="sign-in">Sign in</button>'
      : 'New here? <button type="button" class="link" data-way="sign-up">Create an account</button>'
    fail(problem)
    buttons[0].focus({ preventScroll: true })
  }

  async function go(provider: Provider) {
    fail()
    for (const b of buttons) b.disabled = true
    // The mark keeps going round until Google or GitHub opens.
    const rest = lap($<SVGElement>('.card-mark .mark'), { ms: 1100, keep: true })
    try { await (await openAccounts()).signIn(provider) } catch (e) {
      if (!(e instanceof AccountError)) console.error(e)
      fail(e instanceof AccountError ? e.message : "That didn't work. Try again in a moment.")
      rest()
      for (const b of buttons) b.disabled = false
    }
  }
  // Coming back with the browser's Back button finds the card ready again.
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload() })

  host.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button')
    if (b?.dataset.provider) go(b.dataset.provider as Provider)
    else if (b?.dataset.way) show(b.dataset.way as Way)
    else if (b?.hasAttribute('data-close')) close?.()
  })
  return { show }
}
