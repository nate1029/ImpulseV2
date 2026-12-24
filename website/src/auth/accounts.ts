// Impulse accounts, the same ones the app uses. Supabase says who someone is
// (Google or GitHub only); Impulse Cloud keeps their credits and answers under
// /v1 on this site's own address, which vercel.json passes on to it.
import type { SupabaseClient } from '@supabase/supabase-js'
import { keep, recall } from '../lib/shell'

export type Provider = 'google' | 'github'
export interface Member { name: string; email: string }
export interface Accounts {
  readonly preview: boolean
  /** The signed-in person, if any. Throws when coming back from Google or GitHub did not work. */
  current(): Promise<Member | null>
  /** Leaves the page; people come back to /account/. */
  signIn(provider: Provider): Promise<void>
  signOut(): Promise<void>
  /** Asks Impulse Cloud as this person. */
  api<T>(path: 'me' | 'usage' | 'upgrade-request', body?: object): Promise<T>
}

/** An error whose message is written for the person reading it. */
export class AccountError extends Error {
  constructor(message: string, readonly code: 'signed-out' | '' = '') { super(message) }
}

const LATER = 'Impulse is not answering. Try again in a minute.'
/** The server sleeps after a quiet spell and can take a minute to wake. */
const PATIENCE = 90_000

class CloudAccounts implements Accounts {
  readonly preview = false
  /** What the address said on arrival, before the sign-in library tidies it. */
  private arrival = new URLSearchParams(location.search)
  private constructor(private db: SupabaseClient) {}

  static async connect(service: { url: string; anonKey: string }) {
    const { createClient } = await import('@supabase/supabase-js')
    return new CloudAccounts(createClient(service.url, service.anonKey, { auth: { flowType: 'pkce' } }))
  }

  async current() {
    const { data: { session } } = await this.db.auth.getSession()
    const returning = this.arrival.has('code') || this.arrival.has('error')
    this.arrival = new URLSearchParams()
    if (returning) history.replaceState(null, '', location.pathname + (location.hash.includes('error') ? '' : location.hash))
    if (!session) {
      if (returning) throw new AccountError("That sign-in didn't finish. Try again.")
      return null
    }
    const { email = '', user_metadata: about } = session.user
    return { email, name: String(about?.full_name || about?.name || email.split('@')[0]) }
  }

  async signIn(provider: Provider) {
    const { error } = await this.db.auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/account/` } })
    if (error) throw new AccountError(LATER)
  }

  async signOut() { await this.db.auth.signOut({ scope: 'local' }) }

  async api<T>(path: string, body?: object): Promise<T> {
    const { data: { session } } = await this.db.auth.getSession()
    if (!session) throw new AccountError('Sign in again to continue.', 'signed-out')
    let res: Response
    let data: { message?: string } | null
    try {
      res = await fetch(`/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${session.access_token}`, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(PATIENCE),
      })
      data = await res.json()
    } catch { throw new AccountError(LATER) }
    if (res.status === 401) throw new AccountError('Sign in again to continue.', 'signed-out')
    // Impulse Cloud writes its messages for people.
    if (!res.ok || !data) throw new AccountError(data?.message || LATER)
    return data as T
  }
}

const TRYING = 'impulse-site-preview'
/** Walks through the pages without a real account. Lasts until the tab closes. */
class PreviewAccounts implements Accounts {
  readonly preview = true
  async current() { return recall('session', TRYING) ? { name: 'there', email: 'Preview' } : null }
  async signIn() { keep('session', TRYING, '1'); location.assign('/account/') }
  async signOut() { keep('session', TRYING, null) }
  async api(): Promise<never> { throw new AccountError('Not in the preview.') }
}

/** A quick answer for the header, without loading anything: is a session stored here? */
export function looksSignedIn(): boolean {
  if (import.meta.env.VITE_PREVIEW_ACCOUNTS === '1') return !!recall('session', TRYING)
  try { return Object.keys(localStorage).some(k => /^sb-.+-auth-token(\.0)?$/.test(k)) } catch { return false }
}

let open: Promise<Accounts> | null = null
export function openAccounts(): Promise<Accounts> {
  open ??= connect()
  // A server that did not answer may answer next time.
  open.catch(() => { open = null })
  return open
}
async function connect(): Promise<Accounts> {
  if (import.meta.env.VITE_PREVIEW_ACCOUNTS === '1') return new PreviewAccounts()
  let service = __SIGN_IN__
  try { service ??= (await (await fetch('/v1/config', { signal: AbortSignal.timeout(PATIENCE) })).json()).supabase } catch { /* said below */ }
  if (!service?.url) throw new AccountError(LATER)
  return CloudAccounts.connect(service)
}
