import * as Application from 'expo-application'
import * as Updates from 'expo-updates'
import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'

const MIN_GAP_MS = 30 * 60e3

/**
 * Over-the-air updates (EAS Update). The app already checks once at launch (app.json
 * `checkAutomatically: ON_LOAD`); phones keep apps open for days, so check again whenever the app
 * comes back to the foreground (at most every 30 min). A downloaded update applies on the next
 * launch, never in the middle of what someone is doing. No-op on web and in development builds.
 */
export const useOtaUpdates = () => {
  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) return
    let last = Date.now()
    const sub = AppState.addEventListener('change', async (s) => {
      if (s !== 'active' || Date.now() - last < MIN_GAP_MS) return
      last = Date.now()
      try {
        const r = await Updates.checkForUpdateAsync()
        if (r.isAvailable) await Updates.fetchUpdateAsync()
      } catch (e) {
        console.warn('update check failed', e)
      }
    })
    return () => sub.remove()
  }, [])
}

const RELEASES = 'https://api.github.com/repos/regalstreak/splitter/releases/latest'
export const APK_URL = 'https://github.com/regalstreak/splitter/releases/latest/download/splitter.apk'

/** "1.2.10" > "1.2.9"; anything unparsable counts as 0. */
export const newerThan = (a: string, b: string) => {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d > 0
  }
  return false
}

/** What's running: the installed app (store/APK) version and the over-the-air bundle on top of it. */
export const versionInfo = () => {
  const native = Application.nativeApplicationVersion ?? '0.0.0'
  const build = Application.nativeBuildVersion ?? ''
  const ota = Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.updateId ? Updates.updateId.slice(0, 8) : null
  return { native, build, ota, otaDate: ota ? Updates.createdAt : null, channel: Updates.channel ?? null }
}

/**
 * The APK downloaded from GitHub (channel `apk`; `preview` for APKs from before the stores).
 * Store installs (channel `production`) get native updates from Play / the App Store only: Play
 * doesn't allow an app to point people at another way of updating it.
 */
export const isSideloaded = () => Platform.OS === 'android' && (Updates.channel === 'apk' || Updates.channel === 'preview')

/**
 * A newer installable app on the GitHub release, for the sideloaded APK. Only native changes (new
 * permissions, libraries) need this; everything else arrives over the air.
 */
export const checkNativeUpdate = async (): Promise<{ version: string } | null> => {
  if (!isSideloaded()) return null
  try {
    const res = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json' } })
    if (!res.ok) return null
    const { tag_name } = (await res.json()) as { tag_name?: string }
    return tag_name && newerThan(tag_name, versionInfo().native) ? { version: tag_name.replace(/^v/, '') } : null
  } catch {
    return null
  }
}

/** Check for an over-the-air update now and download it. True when one is ready (restart to apply). */
export const fetchOtaNow = async () => {
  if (Platform.OS === 'web' || __DEV__ || !Updates.isEnabled) return false
  const r = await Updates.checkForUpdateAsync()
  if (!r.isAvailable) return false
  await Updates.fetchUpdateAsync()
  return true
}

export const restartToUpdate = () => Updates.reloadAsync()
