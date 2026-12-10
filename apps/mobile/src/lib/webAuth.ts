/**
 * Web-only OAuth popup handoff.
 *
 * Google's pages set Cross-Origin-Opener-Policy, which severs `window.opener` (and makes
 * `popup.closed` read true) once the popup visits accounts.google.com. So the popup can't
 * postMessage back, and the opener can't tell if it was closed. Instead the /oauth/done page
 * (same origin as this tab) hands the result over a BroadcastChannel, with a localStorage
 * `storage` event as a fallback for browsers without BroadcastChannel.
 */

const CHANNEL = 'splitter-oauth'
const KEY = 'splitter-oauth-result'
const TIMEOUT = 10 * 60e3

export type PopupResult = { type: 'success'; url: string } | { type: 'cancel' }

let pending: ((r: PopupResult) => void) | null = null

export const openOAuthPopup = (url: string): Promise<PopupResult> => {
  // Only one at a time: a new attempt cancels the old one.
  pending?.({ type: 'cancel' })
  const w = 500
  const h = 650
  const left = Math.max(0, window.screenX + (window.outerWidth - w) / 2)
  const top = Math.max(0, window.screenY + (window.outerHeight - h) / 2)
  const popup = window.open(url, 'splitter-oauth', `width=${w},height=${h},left=${left},top=${top}`)
  if (!popup) return Promise.reject(new Error('Your browser blocked the sign-in window. Allow pop-ups for gosplitter.com and try again.'))
  localStorage.removeItem(KEY)

  return new Promise<PopupResult>((resolve) => {
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null
    const finish = (r: PopupResult) => {
      if (pending !== finish) return
      pending = null
      channel?.close()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', onFocus)
      clearTimeout(timer)
      clearTimeout(focusTimer)
      localStorage.removeItem(KEY)
      resolve(r)
    }
    const accept = (u: unknown) => {
      if (typeof u === 'string' && u.startsWith(`${window.location.origin}/oauth/done`)) finish({ type: 'success', url: u })
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY && e.newValue) accept(e.newValue)
    }
    // Back in this tab with no result shortly after: the popup was closed (or abandoned).
    let focusTimer: ReturnType<typeof setTimeout> | undefined
    const onFocus = () => {
      clearTimeout(focusTimer)
      focusTimer = setTimeout(() => finish({ type: 'cancel' }), 2500)
    }
    if (channel) channel.onmessage = (e) => accept((e.data as { url?: unknown })?.url)
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', onFocus)
    const timer = setTimeout(() => finish({ type: 'cancel' }), TIMEOUT)
    pending = finish
  })
}

/** Called by the /oauth/done page (inside the popup). */
export const completeOAuthPopup = () => {
  const url = window.location.href
  try {
    const channel = new BroadcastChannel(CHANNEL)
    channel.postMessage({ url })
    channel.close()
  } catch {
    // no BroadcastChannel: the storage event below still reaches the other tab
  }
  localStorage.setItem(KEY, url)
}
