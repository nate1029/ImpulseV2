// Sign up and sign in from the home page: buttons say it with data-auth, and the
// card opens over the page, so nobody loses their place. Whoever is signed in
// sees the [data-member] links (Download, Account) instead of the [data-guest] ones.
import '../styles/auth.css'
import { looksSignedIn } from '../auth/accounts'
import type { AuthView } from '../auth/view'

export function wireAccount() {
  // The cloud's pages and older links point here for the downloads.
  if (location.hash === '#download') return location.replace('/account/#download')
  const showWho = () => {
    const inside = looksSignedIn()
    for (const el of document.querySelectorAll<HTMLElement>('[data-guest], [data-member]')) el.hidden = el.hasAttribute('data-member') !== inside
  }
  showWho()
  // Signed in or out in another tab, or back from the account page.
  addEventListener('storage', showWho)
  addEventListener('pageshow', showWho)

  const dialog = document.createElement('dialog')
  dialog.className = 'auth-dialog'
  dialog.setAttribute('aria-label', 'Your Impulse account')
  document.body.append(dialog)
  // A click on the backdrop closes it.
  dialog.addEventListener('pointerdown', (e) => { if (e.target === dialog) dialog.close() })

  let view: Promise<AuthView> | null = null
  const openView = () => view ??= import('../auth/view').then(m => m.mountAuth(dialog, { close: () => dialog.close() }))
  for (const button of document.querySelectorAll<HTMLElement>('[data-auth]')) {
    button.addEventListener('pointerenter', openView, { once: true })
    button.addEventListener('click', async () => {
      const v = await openView()
      if (!dialog.open) dialog.showModal()
      v.show(button.dataset.auth === 'sign-in' ? 'sign-in' : 'sign-up')
    })
  }
}
