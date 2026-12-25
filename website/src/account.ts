import './styles/base.css'
import './styles/auth.css'
import './lib/shell'
import { AccountError, openAccounts, wantedBack, type Accounts, type Member } from './auth/accounts'
import { mountAuth } from './auth/view'
import { sendWelcome } from './kit/welcome'
import { wireMarks } from './lib/mark'
import { mountBackdrop } from './lib/signs'

// Where Google and GitHub send people back to. Signed out it is the way in;
// signed in it is the downloads, the credits and a way to ask for more.
wireMarks()
const main = document.querySelector<HTMLElement>('#main')!
const backdrop = document.querySelector<HTMLCanvasElement>('#backdrop')!

function enter(problem?: string) {
  mountBackdrop(backdrop)
  main.className = 'auth-page'
  mountAuth(main).show(location.hash === '#sign-up' ? 'sign-up' : 'sign-in', problem)
}

async function start() {
  let accounts: Accounts
  let member: Member | null
  const back = wantedBack()
  try {
    accounts = await openAccounts()
    member = await accounts.current()
  } catch (e) {
    if (!(e instanceof AccountError)) console.error(e)
    return enter(e instanceof AccountError ? e.message : 'Something went wrong. Try again.')
  }
  if (!member) return enter()
  if (back) return location.replace(back)
  backdrop.remove()
  // Loaded only for people who are in, and the download links with it.
  // What they said while signing up is kept with their account first.
  await sendWelcome(accounts)
  ;(await import('./member')).showMember(main, accounts, member)
}
start()
