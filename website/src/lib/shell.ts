// What every page shares: fonts and storage that may be blocked.
import '@fontsource-variable/schibsted-grotesk/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../styles/base.css'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function keep(store: 'local' | 'session', key: string, value: string | null) {
  try {
    const s = store === 'local' ? localStorage : sessionStorage
    if (value === null) s.removeItem(key)
    else s.setItem(key, value)
  } catch { /* storage is blocked */ }
}

export function recall(store: 'local' | 'session', key: string): string | null {
  try {
    return (store === 'local' ? localStorage : sessionStorage).getItem(key)
  } catch {
    return null
  }
}
