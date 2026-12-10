import Constants from 'expo-constants'
import { Platform } from 'react-native'

/**
 * Server URL. Set EXPO_PUBLIC_API_URL for devices on your LAN / production.
 * Defaults: iOS simulator → localhost, Android emulator → 10.0.2.2 (host loopback).
 */
const devHost = () => {
  // When running from Metro on a real device, reuse the dev machine's LAN IP.
  const hostUri = Constants.expoConfig?.hostUri ?? ''
  const lan = hostUri.split(':')[0]
  if (lan && !/^(localhost|127\.0\.0\.1)$/.test(lan) && Platform.OS === 'android' && !lan.startsWith('10.0.2.')) return lan
  return Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
}

/** On the web the app is served by the same Worker as the API, so production uses its own origin. */
const webDefault = () => (__DEV__ ? 'http://localhost:8791' : globalThis.location.origin)

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === 'web' ? webDefault() : `http://${devHost()}:8791`)).replace(/\/$/, '')
export const SYNC_URL = API_URL.replace(/^http/, 'ws')
export const APP_SCHEME = 'splitter'

/**
 * Release builds only talk to the server over TLS (bearer tokens, sync and money data travel on
 * this connection). Dev builds may use http on the LAN / emulator.
 */
const localhost = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(API_URL) && Platform.OS === 'web'
// EXPO_PUBLIC_INSECURE_API=1: local release builds against a dev server (never set in eas.json)
const insecureOk = process.env.EXPO_PUBLIC_INSECURE_API === '1'
if (!__DEV__ && !API_URL.startsWith('https://') && !localhost && !insecureOk) {
  throw new Error(`Refusing to start: release builds need an https API (got ${API_URL}). Set EXPO_PUBLIC_API_URL.`)
}
