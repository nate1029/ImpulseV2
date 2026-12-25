// Impulse accounts, the same ones the app uses. Supabase says who someone is
// (Google or GitHub only); Impulse Cloud keeps their credits and answers under
// /v1 on this site's own address (api/index.js).
import type { SupabaseClient } from '@supabase/supabase-js'

export type Provider = 'google' | 'github'
export interface Member { name: string; email: string }
export interface Accounts {
  /** The signed-in person, if any. Throws when coming back from Google or GitHub did not work. */
  current(): Promise<Member | null>
  /** Leaves the page; people come back to /account/. */
  signIn(provider: Provider): Promise<void>
  signOut(): Promise<void>
  /** Asks Impulse Cloud as this person. */
  api<T>(path: 'me' | 'usage' | 'upgrade-request' | 'feedback' | 'live-name', body?: object): Promise<T>
  /** Asks what only admins may ask. */
  admin<T>(path: string, body?: object): Promise<T>
}

/** Pages that send people here to sign in, and want them back. */
const BACK: Record<string, string> = { admin: '/admin/', remote: '/live/remote/' }
const next = () => new URLSearchParams(location.search).get('next') ?? ''
/** Where to go once signed in, when another page asked for it. */
export const wantedBack = (): string | undefined => BACK[next()]

/** An error whose message is written for the person reading it. */
export class AccountError extends Error {
  constructor(message: string, readonly code: 'signed-out' | 'not-allowed' | '' = '') { super(message) }
}

const LATER = 'Impulse is not answering. Try again in a minute.'
const PATIENCE = 30_000

class CloudAccounts implements Accounts {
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
    const { error } = await this.db.auth.signInWithOAuth({ provider, options: { redirectTo: `${location.origin}/account/${wantedBack() ? `?next=${next()}` : ''}` } })
    if (error) throw new AccountError(LATER)
  }

  async signOut() { await this.db.auth.signOut({ scope: 'local' }) }

  api<T>(path: string, body?: object) { return this.call<T>(`/v1/${path}`, body) }
  admin<T>(path: string, body?: object) { return this.call<T>(`/admin/api/${path}`, body, { 'x-impulse-admin': '1' }) }

  private async call<T>(address: string, body?: object, more: Record<string, string> = {}): Promise<T> {
    const { data: { session } } = await this.db.auth.getSession()
    if (!session) throw new AccountError('Sign in again to continue.', 'signed-out')
    let res: Response
    let data: { message?: string; error?: string } | null
    try {
      res = await fetch(address, {
        method: body ? 'POST' : 'GET',
        headers: { ...more, authorization: `Bearer ${session.access_token}`, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(PATIENCE),
      })
      data = await res.json()
    } catch { throw new AccountError(LATER) }
    if (res.status === 401) throw new AccountError('Sign in again to continue.', 'signed-out')
    // Impulse Cloud writes its messages for people; the admin side calls them `error`.
    if (!res.ok || !data) throw new AccountError(data?.message || (address.startsWith('/admin') && data?.error) || LATER, res.status === 403 ? 'not-allowed' : '')
    return data as T
  }
}

/** A quick answer for the header, without loading anything: is a session stored here? */
export function looksSignedIn(): boolean {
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
  let service = __SIGN_IN__
  try { service ??= (await (await fetch('/v1/config', { signal: AbortSignal.timeout(PATIENCE) })).json()).supabase } catch { /* said below */ }
  if (!service?.url) throw new AccountError(LATER)
  return CloudAccounts.connect(service)
}
