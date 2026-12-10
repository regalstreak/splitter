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
/**
 * The production domain (e.g. splitter.app). Makes https://<domain>/j/<code> invite links open the
 * app (iOS universal links, Android app links); the server publishes the matching
 * apple-app-site-association / assetlinks.json once APPLE_TEAM_ID / ANDROID_CERT_SHA256 are set.
 */
const domain = process.env.APP_DOMAIN

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  ios: {
    ...config.ios,
    usesAppleSignIn: appleSignIn,
    ...(domain ? { associatedDomains: [`applinks:${domain}`] } : {}),
    ...(production ? { infoPlist: { ...config.ios?.infoPlist, NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false } } } : {}),
  },
  android: {
    ...config.android,
    ...(domain
      ? { intentFilters: [{ action: 'VIEW', autoVerify: true, data: [{ scheme: 'https', host: domain, pathPrefix: '/j/' }], category: ['BROWSABLE', 'DEFAULT'] }] }
      : {}),
  },
  plugins: [
    ...(config.plugins ?? []),
    ['expo-build-properties', { android: { usesCleartextTraffic: !production } }],
  ],
})
