import type { ConfigContext, ExpoConfig } from 'expo/config'

/**
 * APP_VARIANT=production (set by the EAS preview/production profiles) builds a store-grade app:
 * no cleartext HTTP. Anything else is a development build that may talk to a LAN/emulator
 * server over http.
 */
const production = process.env.APP_VARIANT === 'production'
/**
 * The Sign in with Apple entitlement needs a signed build even on the simulator. Unsigned local
 * simulator builds can opt out with NO_APPLE_SIGNIN=1; the app then hides the Apple button.
 */
const appleSignIn = production || process.env.NO_APPLE_SIGNIN !== '1'

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  ios: { ...config.ios, usesAppleSignIn: appleSignIn },
  plugins: [
    ...(config.plugins ?? []),
    ['expo-build-properties', { android: { usesCleartextTraffic: !production } }],
  ],
})
