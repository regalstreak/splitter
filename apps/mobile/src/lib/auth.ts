import * as AppleAuthentication from 'expo-apple-authentication'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as WebBrowser from 'expo-web-browser'
import { Platform } from 'react-native'

import { api, ApiError, setUnauthorizedHandler, type SignInResult } from './api.ts'
import { API_URL, APP_SCHEME } from './config.ts'
import { makeNonce, makePkce } from './pkce.ts'
import { kv } from './prefs.ts'
import { openOAuthPopup } from './webAuth.ts'
import { useSession } from './session.ts'
import { wipeLocalData } from './platform/adapter'
import { resetStores } from './stores.ts'

export const device = () => ({ name: Device.deviceName ?? Device.modelName ?? Platform.OS, platform: Platform.OS })

/** Store the session; the navigator then switches into the app. */
export const completeSignIn = async (r: SignInResult, name?: string) => {
  await useSession.getState().signIn({ token: r.token, userId: r.user.id, name: name ?? r.user.name })
}

// ---- email code -----------------------------------------------------------------------------

export const sendEmailCode = (email: string) => api.emailStart(email.trim())
export const verifyEmailCode = (email: string, code: string) => api.emailVerify(email.trim(), code, device())

// ---- Apple ----------------------------------------------------------------------------------

/** iOS only, and only in builds that carry the Sign in with Apple entitlement. */
export const appleAvailable = () =>
  Platform.OS === 'ios' && Constants.expoConfig?.ios?.usesAppleSignIn ? AppleAuthentication.isAvailableAsync() : Promise.resolve(false)

/** Returns null if the user cancelled. */
export const signInWithApple = async () => {
  const nonce = await makeNonce()
  let cred: AppleAuthentication.AppleAuthenticationCredential
  try {
    cred = await AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce: nonce.hashed,
    })
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null
    throw e
  }
  if (!cred.identityToken) throw new Error('Apple did not return an identity token')
  const name = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' ') || null
  return api.apple(cred.identityToken, nonce.raw, name, device())
}

// ---- Google (browser OAuth + PKCE) ------------------------------------------------------------

/** Returns null if the user cancelled. Only this app (holding the PKCE verifier) can redeem the code. */
export const signInWithGoogle = async () => {
  const { verifier, challenge } = await makePkce()
  const web = Platform.OS === 'web'
  const start = `${API_URL}/auth/google/start?code_challenge=${challenge}${web ? '&client=web' : ''}`
  const result = web ? await openOAuthPopup(start) : await WebBrowser.openAuthSessionAsync(start, `${APP_SCHEME}://auth`)
  if (result.type !== 'success') return null
  const url = new URL(result.url)
  const error = url.searchParams.get('error')
  if (error) return error === 'cancelled' ? null : Promise.reject(new Error('Google sign-in failed. Try again.'))
  const code = url.searchParams.get('code')
  if (!code) throw new Error('Google sign-in failed. Try again.')
  return api.exchange(code, verifier, device())
}

/** Connect Gmail (read-only) to the signed-in account. Returns the connected address, or null if cancelled. */
export const connectGmail = async () => {
  const { verifier, challenge } = await makePkce()
  const web = Platform.OS === 'web'
  const { url } = await api.gmailLink(challenge, web ? 'web' : 'app')
  const result = web ? await openOAuthPopup(url) : await WebBrowser.openAuthSessionAsync(url, `${APP_SCHEME}://mail`)
  if (result.type !== 'success') return null
  const back = new URL(result.url)
  const error = back.searchParams.get('error')
  if (error === 'cancelled') return null
  if (error === 'gmail_permission_missing') throw new Error('Splitter needs permission to read your bank alert emails. Tick the Gmail box and try again.')
  if (error) throw new Error('Could not connect Gmail. Try again.')
  const code = back.searchParams.get('code')
  if (!code) throw new Error('Could not connect Gmail. Try again.')
  return (await api.gmailComplete(code, verifier)).email
}

// ---- dev ------------------------------------------------------------------------------------

/** Local development server only (the server refuses this in production). */
export const devSignIn = (name: string) => api.devSignup({ name })

// ---- sign out / delete ----------------------------------------------------------------------

const PENDING_WIPE = 'splitter.pendingWipe'

/** Finish any wipe that couldn't complete last time (e.g. a database was still open). Call at startup. */
export const completePendingWipes = async () => {
  const pending = kv.get<string[]>(PENDING_WIPE, [])
  if (!pending.length) return
  const left: string[] = []
  for (const id of pending) if (!(await wipeLocalData(id))) left.push(id)
  kv.set(PENDING_WIPE, left)
}

/**
 * Sign out of this device: revoke the session on the server, close every local database and
 * erase this account's offline data from the phone.
 */
export const signOut = async (opts: { everywhere?: boolean; skipServer?: boolean } = {}) => {
  const s = useSession.getState().session
  if (!s) return
  if (!opts.skipServer) {
    try {
      if (opts.everywhere) await api.logoutAll()
      await api.logout()
    } catch (e) {
      // Offline: the token is still forgotten locally and the session expires server-side.
      if (!(e instanceof ApiError) || e.status !== 401) console.warn('logout request failed', e)
    }
  }
  await useSession.getState().signOut()
  await resetStores(s.userId)
  kv.set(PENDING_WIPE, [...new Set([...kv.get<string[]>(PENDING_WIPE, []), s.userId])])
  await completePendingWipes()
  // Web: the sync workers can still hold the database files open, so the wipe may not finish
  // until they're gone. A full reload ends them; the wipe then completes at startup, before any
  // sign-in can reopen the old data.
  if (Platform.OS === 'web' && kv.get<string[]>(PENDING_WIPE, []).length) location.replace('/onboarding')
}

/** Permanently delete the account on the server, then sign out and erase local data. */
export const deleteAccount = async () => {
  await api.deleteAccount()
  await signOut({ skipServer: true })
}

// A revoked/expired session anywhere (another device signed us out, account deleted) → sign out here.
let handlingUnauthorized = false
setUnauthorizedHandler(() => {
  if (handlingUnauthorized) return
  handlingUnauthorized = true
  signOut({ skipServer: true }).finally(() => {
    handlingUnauthorized = false
  })
})

