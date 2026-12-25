import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { toHtml } from './markdown'

const root = import.meta.dirname
/** Impulse Cloud while developing: `npm run dev` in cloud/. On Vercel it is this same site. */
const CLOUD = process.env.IMPULSE_CLOUD_URL || 'http://localhost:8787'
// Both are public. Without them the page asks /v1/config when someone signs in.
const { SUPABASE_URL: url, SUPABASE_ANON_KEY: anonKey } = process.env

/** /privacy/ is the repository's PRIVACY.md. */
const policy: Plugin = {
  name: 'privacy-policy',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace('<!-- PRIVACY.md -->', () => toHtml(readFileSync(resolve(root, '../PRIVACY.md'), 'utf8'))) },
}
/** The console's page is a plain file in public/, which the development server only finds by its full name. */
const admin: Plugin = {
  name: 'admin-page',
  configureServer: ({ middlewares }) => { middlewares.use((req, _res, next) => { if (/^\/admin\/?($|\?)/.test(req.url!)) req.url = '/admin/index.html'; next() }) },
}
const proxy = Object.fromEntries(['/v1', '/admin/api'].map(path => [path, { target: CLOUD, changeOrigin: true }]))

export default defineConfig({
  plugins: [policy, admin],
  define: { __SIGN_IN__: JSON.stringify(url && anonKey ? { url, anonKey } : null) },
  server: { port: 5190, strictPort: true, proxy, fs: { allow: ['..'] } },
  preview: { port: 5191, strictPort: true, proxy },
  build: {
    target: 'es2022',
    // The static pages. The live screen and its remote are not linked from anywhere. The admin console is in public/admin/.
    rollupOptions: { input: { home: resolve(root, 'index.html'), account: resolve(root, 'account/index.html'), privacy: resolve(root, 'privacy/index.html'), live: resolve(root, 'live/index.html'), remote: resolve(root, 'live/remote/index.html') } },
  },
})
