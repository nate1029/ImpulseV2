/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_PREVIEW_ACCOUNTS?: string
}
/** Impulse Cloud's address, and its sign-in service if it answered during the build (vite.config.ts). */
declare const __CLOUD__: string
declare const __SIGN_IN__: { url: string; anonKey: string } | null
declare module '@wokwi/elements/dist/esm/*'
