// The installers people get after signing in. For a new release, change this and nothing else.
export const RELEASE = {
  version: '2.0.0-beta.2',
  repo: 'Meet-1010/Impulse-IDE-v2',
  /** False while the app on offer is from before Impulse accounts: the page then says so. */
  usesAccount: false,
}

const file = (name: string) => `https://github.com/${RELEASE.repo}/releases/download/v${RELEASE.version}/${name}`
const v = RELEASE.version
export const notes = `https://github.com/${RELEASE.repo}/releases/tag/v${v}`

export type System = 'mac' | 'windows' | 'linux'
export interface Download { label: string; detail: string; href: string }
export const DOWNLOADS: Record<System, { name: string; how: string; files: Download[] }> = {
  mac: {
    name: 'macOS',
    how: 'Open the file and drag Impulse to Applications. The first time, allow it in System Settings, Privacy & Security, Open Anyway.',
    files: [
      { label: 'Apple silicon', detail: 'M1 and newer, .dmg', href: file(`Impulse-IDE-${v}-arm64.dmg`) },
      { label: 'Intel', detail: '.dmg', href: file(`Impulse-IDE-${v}-x64.dmg`) },
    ],
  },
  windows: {
    name: 'Windows',
    how: 'Run the installer. If Windows warns you, choose More info, then Run anyway: the beta is not signed yet.',
    files: [{ label: '64-bit', detail: 'Installer, .exe', href: file(`Impulse-IDE-Setup-${v}.exe`) }],
  },
  linux: {
    name: 'Linux',
    how: 'On Ubuntu and Debian take the .deb. Anywhere else, make the AppImage executable and open it.',
    files: [
      { label: 'Ubuntu, Debian', detail: '64-bit, .deb', href: file(`impulse-ide_${v}_amd64.deb`) },
      { label: 'AppImage', detail: '64-bit', href: file(`Impulse-IDE-${v}-x86_64.AppImage`) },
    ],
  },
}

/** The visitor's system, as far as the browser says. Phones count as none of them. */
export function thisSystem(): System | null {
  const ua = navigator.userAgent
  if (/Android|iPhone|iPad|Mobile/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return null
  return /Windows/.test(ua) ? 'windows' : /Mac/.test(ua) ? 'mac' : /Linux|X11|CrOS/.test(ua) ? 'linux' : null
}
