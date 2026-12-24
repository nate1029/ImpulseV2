import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const root = import.meta.dirname
// Impulse Cloud's address is written down once: in vercel.json, which passes /v1 on to it.
const { rewrites } = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'))
const CLOUD = process.env.IMPULSE_CLOUD_URL || new URL(rewrites[0].destination).origin

/** Where people sign in: the public address and key the server gives every visitor. Asked once per build, so nobody waits for a sleeping server. */
async function signInService() {
  try {
    const { supabase } = await (await fetch(`${CLOUD}/v1/config`, { signal: AbortSignal.timeout(90_000) })).json()
    return supabase?.url && supabase?.anonKey ? supabase : null
  } catch {
    console.warn(`${CLOUD} did not answer. The site will ask it when someone signs in.`)
    return null
  }
}

export default defineConfig(async ({ command }) => {
  const proxy = { '/v1': { target: CLOUD, changeOrigin: true } }
  const building = command === 'build' && process.env.VITE_PREVIEW_ACCOUNTS !== '1'
  return {
    define: { __CLOUD__: JSON.stringify(CLOUD), __SIGN_IN__: JSON.stringify(building ? await signInService() : null) },
    server: { port: 5190, strictPort: true, proxy },
    preview: { port: 5191, strictPort: true, proxy },
    build: {
      target: 'es2022',
      // Three static pages: home, the account page and the privacy note.
      rollupOptions: { input: { home: resolve(root, 'index.html'), account: resolve(root, 'account/index.html'), privacy: resolve(root, 'privacy/index.html') } },
    },
  }
})
