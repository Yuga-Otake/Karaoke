// Home-screen web apps on iPhone keep serving the page they first loaded.
// Check /version.json (never cached) on launch and whenever the app comes back
// to the foreground; if a newer build is deployed, reload onto it.

const CHECK_INTERVAL_MS = 15_000
const RETRY_AFTER_MS = 2 * 60_000
let lastCheck = 0

export type UpdateResult = 'reloading' | 'latest' | 'offline'

export async function checkForUpdate(force = false): Promise<UpdateResult> {
  if (import.meta.env.DEV) return 'latest'
  const now = Date.now()
  if (!force && now - lastCheck < CHECK_INTERVAL_MS) return 'latest'
  lastCheck = now
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}version.json?t=${now}`, { cache: 'no-store' })
    if (!res.ok) return 'offline'
    const { build } = await res.json()
    if (!build || build === __BUILD_ID__) return 'latest'
    // Guard against a reload loop if the CDN briefly still serves the old page,
    // but try again after a couple of minutes (iPhone keeps sessions for days)
    try {
      const prev = JSON.parse(sessionStorage.getItem('reloadedFor') ?? 'null')
      if (!force && prev && prev.build === build && now - prev.at < RETRY_AFTER_MS) return 'latest'
      sessionStorage.setItem('reloadedFor', JSON.stringify({ build, at: now }))
    } catch { /* ignore */ }
    // A fresh query string bypasses the cached index.html
    const url = new URL(window.location.href)
    url.searchParams.set('v', build)
    window.location.replace(url.toString())
    return 'reloading'
  } catch {
    return 'offline'
  }
}

export function startAutoUpdate() {
  checkForUpdate()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate()
  })
  window.addEventListener('pageshow', () => checkForUpdate())
  window.addEventListener('focus', () => checkForUpdate())
}

export const BUILD_ID = __BUILD_ID__

/** "202611290527-ab12" (UTC) → local "11/29 14:27" */
export function buildLabel(id = BUILD_ID): string {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(id)
  if (!m) return id
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]))
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
