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
