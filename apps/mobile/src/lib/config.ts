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

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost()}:8791`).replace(/\/$/, '')
export const SYNC_URL = API_URL.replace(/^http/, 'ws')
export const APP_SCHEME = 'splitter'

/**
 * Release builds only talk to the server over TLS (bearer tokens, sync and money data travel on
 * this connection). Dev builds may use http on the LAN / emulator.
 */
if (!__DEV__ && !API_URL.startsWith('https://')) {
  throw new Error(`Refusing to start: release builds need an https API (got ${API_URL}). Set EXPO_PUBLIC_API_URL.`)
}
