import { isAndroidWeb } from './adapter.web.ts'

/**
 * On Android, LiveStore runs in single-tab mode (see adapter.web.ts): the sync worker
 * belongs to the page and is frozen with it when the tab sits in the background. After the
 * freeze its live pull and push never resume (reproduced: no reconnect, nothing in or out for
 * 90s+), so the tab silently shows stale data. Desktop (SharedWorker) is unaffected.
 *
 * Recovery: when a frozen / long-hidden page comes back, reload it. All data is local (OPFS), so
 * this takes about a second and starts a fresh sync connection that catches up both ways.
 */
const HIDDEN_RELOAD_MS = 4 * 60_000 // Chrome freezes / intensively throttles background tabs after ~5 min

export const installSyncRecovery = () => {
  if (typeof window === 'undefined' || !isAndroidWeb()) return
  let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
  let reloading = false
  const reload = (why: string) => {
    if (reloading) return
    reloading = true
    console.info(`[splitter] reloading to restart sync (${why})`)
    location.reload()
  }
  // Page Lifecycle API: fired only if the page was actually frozen.
  document.addEventListener('resume', () => reload('resumed from freeze'))
  // Restored from the back/forward cache: workers and sockets are gone.
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) reload('restored from bfcache')
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now()
      return
    }
    if (hiddenAt !== null && Date.now() - hiddenAt >= HIDDEN_RELOAD_MS) reload('long in background')
    hiddenAt = null
  })
}
