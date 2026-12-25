// What a signed-in person sees on /account/: the downloads first, then their
// credits, a way to ask for more, and what they used.
import './styles/member.css'
import { AccountError, type Accounts, type Member } from './auth/accounts'
import { mountFeedback } from './kit/welcome'
import { $, animate } from './lib/canvas'
import { Panel, words } from './lib/panel'
import { RELEASES, SYSTEMS, newestRelease, thisSystem, type Release, type System } from './lib/release'

interface Me {
  user: { name: string; email: string }
  isAdmin: boolean
  announcement: string | null
  liveName: string | null
  gaveFeedback: boolean
  credits: { remaining: number; planName: string; refillCredits: number; periodHours: number | null; periodEnd: string; bonusCredits: number } | null
}
interface Usage { recent: { at: string; credits: number }[] }

const arrow = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M6.5 11 12 16.5 17.5 11M5 20h14"/></svg>'

function downloads({ files }: Release): string {
  const mine = thisSystem()
  const order = (Object.keys(SYSTEMS) as System[]).filter(id => files[id].length).sort((a, b) => Number(b === mine) - Number(a === mine))
  return order.map((id) => {
    const { name, how } = SYSTEMS[id]
    return `<section class="system${id === mine ? ' mine' : ''}"><h2>${name}</h2>${files[id].map(f => `<a class="file" href="${f.href}" data-file>${arrow}<span><strong>${f.label}</strong><small>${f.detail}</small></span></a>`).join('')}<p>${how}</p></section>`
  }).join('')
}

async function offer() {
  const version = $('#version')
  try {
    const release = await newestRelease()
    if (!release) { version.textContent = 'The first version is on its way. Come back soon.'; return }
    version.innerHTML = `Version ${release.version}. Free and open source. <a href="${release.notes}" target="_blank" rel="noopener">What’s in it</a>`
    $('#systems').innerHTML = downloads(release)
  } catch {
    version.innerHTML = `The list of downloads did not load. <a href="${RELEASES}" target="_blank" rel="noopener">Find them on GitHub</a>`
  }
}

const PAGE = `
<div class="greeting"><canvas id="hello" aria-hidden="true"></canvas></div>
<p class="banner" id="news" hidden></p>
<section class="get" id="download" aria-labelledby="get-title">
  <h1 id="get-title">Download Impulse</h1>
  <p class="version" id="version" role="status">Looking for the newest version…</p>
  ${thisSystem() ? '' : '<p class="version">Impulse runs on a computer. Open this page there and sign in to install it.</p>'}
  <div class="systems" id="systems"></div>
</section>
<section class="credits" aria-labelledby="credits-title">
  <div>
    <h2 id="credits-title">Credits left</h2>
    <p class="left" id="left">…</p>
    <p id="plan" role="status">Loading…</p>
    <button type="button" class="btn" id="again" hidden>Try again</button>
  </div>
  <form id="more" hidden>
    <h2><label for="message">Need more credits?</label></h2>
    <textarea class="text" id="message" maxlength="500" rows="4" required placeholder="What are you building, and how much do you need?"></textarea>
    <button type="submit" class="btn primary">Send to the team</button>
    <p id="sent" role="status"></p>
  </form>
  <div class="used" id="used" hidden><h2>Recent use</h2><table><thead><tr><th scope="col">When</th><th scope="col">Credits</th></tr></thead><tbody></tbody></table></div>
</section>
<section class="tell" id="tell" hidden>
  <form></form>
  <div><button type="submit" class="btn primary" form="tell-form">Send feedback</button><p id="told" role="status"></p></div>
  <label class="agree"><input type="checkbox" id="show-name" /><span>Show my first name on Impulse’s live screen</span></label>
</section>
<footer class="end"><a href="/">Back to the website</a><a href="/privacy/">Privacy</a></footer>`

const number = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 })
const every = (hours: number | null) => (!hours ? 'every month' : hours === 1 ? 'every hour' : hours === 24 ? 'every day' : `every ${hours} hours`)

export function showMember(main: HTMLElement, accounts: Accounts, member: Member) {
  main.className = 'member-page'
  main.innerHTML = PAGE
  $('#email').textContent = member.email
  $('#back').hidden = true

  const out = $<HTMLButtonElement>('#signOut')
  out.hidden = false
  const leave = async () => { await accounts.signOut().catch(() => {}); location.replace('/account/') }
  out.addEventListener('click', () => { out.disabled = true; leave() })

  /* The sign says hello, and answers when a download starts. */
  const hello = `Hi ${member.name.trim().split(/\s+/)[0].slice(0, 14) || 'there'}`
  let says = hello
  const draw = () => sign.show(g => words(g, says))
  const sign: Panel = new Panel($<HTMLCanvasElement>('#hello'), (w, h) => {
    const pitch = Math.max(4, Math.min(h / 21, w / (hello.length * 6 + 4)))
    return [Math.floor(w / pitch), Math.floor(h / pitch)]
  }, () => queueMicrotask(() => { draw(); if (still) { sign.step(0, true); sign.paint() } }))
  const still = animate(sign.canvas, (_t, dt) => { sign.step(dt); sign.paint() })
  const say = (text: string) => { says = text; draw(); if (still) { sign.step(0, true); sign.paint() } }
  let back = 0
  $('#systems').addEventListener('click', (e) => {
    if (!(e.target as Element).closest('[data-file]')) return
    say('On its way')
    clearTimeout(back)
    back = window.setTimeout(() => say(hello), 7000)
  })
  offer()

  // The section did not exist yet when the browser looked for #download.
  if (location.hash === '#download') $('#download').scrollIntoView()
  credits(accounts, leave)
}

/** Feedback, at any time, and the name on the live screen. */
function tell(accounts: Accounts, me: Me, said: (e: unknown) => string) {
  const section = $('#tell')
  if (!section.hidden) return
  section.hidden = false
  const form = $<HTMLFormElement>('form', section)
  form.id = 'tell-form'
  const feedback = mountFeedback(form)
  const title = () => { $('h2', form).textContent = me.gaveFeedback ? 'Anything else to tell us?' : 'How is Impulse for you?' }
  title()
  const button = $<HTMLButtonElement>('button[type=submit]', section), note = $('#told')
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const { message, topics, origin } = feedback.read()
    if (!message && !topics.length) return $('textarea', form).focus()
    button.disabled = true
    try {
      await accounts.api('feedback', { message: message || topics.join(', '), topics, origin, source: 'account' })
      me.gaveFeedback = true
      form.querySelector('textarea')!.value = ''
      for (const b of form.querySelectorAll('[aria-pressed]')) b.setAttribute('aria-pressed', 'false')
      title()
      note.textContent = 'Sent. Thank you, we read all of it.'
    } catch (error) { note.textContent = said(error) }
    button.disabled = false
  })
  const agree = $<HTMLInputElement>('#show-name', section)
  agree.checked = !!me.liveName
  agree.addEventListener('change', async () => {
    try { await accounts.api('live-name', { show: agree.checked }) } catch (error) { agree.checked = !agree.checked; note.textContent = said(error) }
  })
}

async function credits(accounts: Accounts, leave: () => void) {
  const plan = $('#plan')
  const again = $<HTMLButtonElement>('#again')
  const said = (e: unknown) => {
    if (e instanceof AccountError && e.code === 'signed-out') leave()
    if (!(e instanceof AccountError)) console.error(e)
    return e instanceof AccountError ? e.message : 'Something went wrong. Try again.'
  }

  const load = async () => {
    again.hidden = true
    plan.textContent = 'Loading…'
    try {
      // This first question also opens the account on Impulse Cloud, with its welcome credits.
      const me = await accounts.api<Me>('me')
      if (me.isAdmin) { const a = $<HTMLAnchorElement>('#admin'); a.href = '/admin/'; a.hidden = false }
      if (me.announcement) { const n = $('#news'); n.textContent = me.announcement; n.hidden = false }
      tell(accounts, me, said)
      const c = me.credits
      if (!c) { plan.textContent = 'Your credits start once your email address is confirmed.'; return }
      $('#left').textContent = number(c.remaining)
      const next = new Date(c.periodEnd).toLocaleString(undefined, c.periodHours ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'long' })
      plan.textContent = `${c.planName} plan: ${number(c.refillCredits)} credits ${every(c.periodHours)}, next on ${next}.${c.bonusCredits > 0 ? ` ${number(c.bonusCredits)} of your credits never expire.` : ''}`
      $('#more').hidden = false
      const { recent } = await accounts.api<Usage>('usage')
      if (recent.length) {
        $('#used tbody').replaceChildren(...recent.map((r) => {
          const row = document.createElement('tr')
          for (const text of [new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), number(r.credits)]) row.append(Object.assign(document.createElement('td'), { textContent: text }))
          return row
        }))
        $('#used').hidden = false
      }
    } catch (e) { plan.textContent = said(e); again.hidden = false }
  }
  again.addEventListener('click', load)

  const form = $<HTMLFormElement>('#more')
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const button = form.querySelector('button')!
    const message = $<HTMLTextAreaElement>('#message')
    const note = message.value.trim()
    if (!note) return message.focus()
    button.disabled = true
    try {
      await accounts.api('upgrade-request', { plan: 'credits', note })
      form.reset()
      $('#sent').textContent = 'Sent. The Impulse team has your message and your email address.'
    } catch (error) { $('#sent').textContent = said(error) }
    button.disabled = false
  })
  await load()
}
