// The installers people get after signing in: whatever GitHub's newest published release holds.
// Publishing a release is all it takes; nothing changes here.
export const REPO = 'nate1029/ImpulseV2'
export const RELEASES = `https://github.com/${REPO}/releases`

export type System = 'mac' | 'windows' | 'linux'
export interface Download { label: string; detail: string; href: string }
export interface Release { version: string; notes: string; files: Record<System, Download[]> }

/** Which installer is which, by the names electron-builder gives them (package.json). */
const KINDS: { system: System; name: RegExp; label: string; detail: string }[] = [
  { system: 'mac', name: /-arm64\.dmg$/, label: 'Apple silicon', detail: 'M1 and newer, .dmg' },
  { system: 'mac', name: /-x64\.dmg$/, label: 'Intel', detail: '.dmg' },
  { system: 'windows', name: /-Setup-.*\.exe$/, label: '64-bit', detail: 'Installer, .exe' },
  { system: 'linux', name: /_amd64\.deb$/, label: 'Ubuntu, Debian', detail: '64-bit, .deb' },
  { system: 'linux', name: /-x86_64\.AppImage$/, label: 'AppImage', detail: '64-bit' },
]

export const SYSTEMS: Record<System, { name: string; how: string }> = {
  mac: { name: 'macOS', how: 'Open the file and drag Impulse to Applications. The first time, allow it in System Settings, Privacy & Security, Open Anyway.' },
  windows: { name: 'Windows', how: 'Run the installer. If Windows warns you, choose More info, then Run anyway: the beta is not signed yet.' },
  linux: { name: 'Linux', how: 'On Ubuntu and Debian take the .deb. Anywhere else, make the AppImage executable and open it; ESP32 simulation then needs the packages pixman, libgcrypt, SDL2 and libslirp.' },
}

/** The newest release with installers, or null when there is none yet. */
export async function newestRelease(): Promise<Release | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
  const releases: { draft: boolean; tag_name: string; html_url: string; assets: { name: string; browser_download_url: string }[] }[] = await res.json()
  for (const r of releases) {
    const files: Release['files'] = { mac: [], windows: [], linux: [] }
    for (const { system, name, label, detail } of KINDS) {
      const asset = r.assets.find(a => name.test(a.name))
      if (asset) files[system].push({ label, detail, href: asset.browser_download_url })
    }
    if (!r.draft && Object.values(files).some(f => f.length)) return { version: r.tag_name.replace(/^v/, ''), notes: r.html_url, files }
  }
  return null
}

/** The visitor's system, as far as the browser says. Phones count as none of them. */
export function thisSystem(): System | null {
  const ua = navigator.userAgent
  if (/Android|iPhone|iPad|Mobile/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return null
  return /Windows/.test(ua) ? 'windows' : /Mac/.test(ua) ? 'mac' : /Linux|X11|CrOS/.test(ua) ? 'linux' : null
}
