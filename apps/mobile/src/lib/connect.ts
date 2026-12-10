/** Web: a pending MCP consent handle while the user signs in (this tab only). */
export const PENDING_CONNECT = 'splitter.connect'

/**
 * Where a signed-out user was headed (an invite link). Kept in memory: sign-in happens in the same
 * running app, and a stale invite shouldn't resurface after a restart.
 */
let pendingPath: string | null = null
export const setPendingPath = (path: string | null) => {
  pendingPath = path
}
export const takePendingPath = () => {
  const p = pendingPath
  pendingPath = null
  return p
}
