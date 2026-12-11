import { kv } from './prefs.ts'

/** Web: a pending MCP consent handle while the user signs in (this tab only). */
export const PENDING_CONNECT = 'splitter.connect'

/**
 * Where a signed-out user was headed (an invite link), finished once they're signed in. Stored,
 * not just in memory: sign-up can reload the page (the browser drops the tab while you fetch the
 * code from your mail app, Google sign-in on some phones) or restart the app. Expires after a day
 * so a stale invite doesn't resurface.
 */
const PENDING_PATH = 'splitter.pendingPath'
const PENDING_TTL = 864e5
export const setPendingPath = (path: string | null) => {
  if (path) kv.set(PENDING_PATH, { path, at: Date.now() })
  else kv.remove(PENDING_PATH)
}
/** The pending path without consuming it (onboarding shows which group you're joining). */
export const peekPendingPath = (): string | null => {
  const p = kv.get<{ path: string; at: number } | null>(PENDING_PATH, null)
  return p && Date.now() - p.at < PENDING_TTL ? p.path : null
}
export const takePendingPath = () => {
  const p = peekPendingPath()
  kv.remove(PENDING_PATH)
  return p
}
