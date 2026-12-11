import '../polyfill.ts'

import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider } from '@react-navigation/native'
import { StoreRegistryProvider } from '@livestore/react'
import { useFonts } from 'expo-font'
import * as SplashScreen from 'expo-splash-screen'
import { router, Stack, usePathname } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useMemo, type ReactNode } from 'react'
import { Platform, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { completePendingWipes } from '../lib/auth.ts'
import { installSyncRecovery } from '../lib/platform/lifecycle'
import { PENDING_CONNECT, takePendingPath } from '../lib/connect.ts'
import { useOtaUpdates } from '../lib/updates.ts'
import { useSession } from '../lib/session.ts'
import { useRegistry } from '../lib/stores.ts'
import { ThemeProvider, useTheme } from '../theme/index.tsx'
import { useDesktop } from '../ui/desktop.tsx'
import { ToastHost } from '../ui/layout.tsx'

SplashScreen.preventAutoHideAsync().catch(() => {})
// Erase offline data of accounts that signed out while their databases were still open.
completePendingWipes()
// Android Chrome web: restart sync after the tab was frozen in the background.
installSyncRecovery()

const FONTS = {
  SplitterDisplayBlack: require('../../assets/fonts/Display-Black.ttf'),
  SplitterDisplayLight: require('../../assets/fonts/Display-Light.ttf'),
  SplitterHeroBlack: require('../../assets/fonts/Hero-Black.ttf'),
  SplitterTextRegular: require('../../assets/fonts/Text-Regular.ttf'),
  SplitterTextMedium: require('../../assets/fonts/Text-Medium.ttf'),
  SplitterTextSemiBold: require('../../assets/fonts/Text-SemiBold.ttf'),
  SplitterTextBold: require('../../assets/fonts/Text-Bold.ttf'),
}

const Root = () => {
  const t = useTheme()
  const { ready: sessionReady, session, load } = useSession()
  const { registry, generation } = useRegistry()
  const [fontsLoaded, fontError] = useFonts(FONTS)
  const ready = sessionReady && (fontsLoaded || Boolean(fontError))

  useEffect(() => {
    load()
  }, [load])
  useOtaUpdates()

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(t.bg).catch(() => {})
  }, [t.bg])

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {})
  }, [ready])

  // once signed in, finish what a link started: an invite, or (web) an assistant asking to connect
  useEffect(() => {
    if (!ready || !session) return
    const pending = takePendingPath()
    if (pending) {
      setTimeout(() => router.replace(pending as never), 0)
      return
    }
    if (Platform.OS !== 'web' || typeof sessionStorage === 'undefined') return
    if (sessionStorage.getItem(PENDING_CONNECT) && !window.location.pathname.startsWith('/connect')) setTimeout(() => router.replace('/connect'), 0)
  }, [ready, session])

  const navTheme = useMemo(() => {
    const base = t.scheme === 'light' ? DefaultTheme : DarkTheme
    return { ...base, colors: { ...base.colors, background: t.bg, card: t.bg, text: t.text, border: t.border, primary: t.accent } }
  }, [t])

  if (!ready) return null

  return (
    <NavThemeProvider value={navTheme}>
      <StatusBar style={t.scheme === 'light' ? 'dark' : 'light'} />
      <StoreRegistryProvider key={generation} storeRegistry={registry}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
          <Stack.Protected guard={!session}>
            <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
          </Stack.Protected>
          <Stack.Protected guard={Boolean(session)}>
            <Stack.Screen name="(app)" options={{ animation: 'fade' }} />
          </Stack.Protected>
          <Stack.Screen name="auth" />
          <Stack.Screen name="oauth/done" />
          <Stack.Screen name="connect" options={{ animation: 'fade' }} />
          <Stack.Screen name="invite/[code]" />
          <Stack.Screen name="j/[code]" />
        </Stack>
      </StoreRegistryProvider>
      <ToastHost />
    </NavThemeProvider>
  )
}

/**
 * Web on a narrow screen: keep the phone-shaped layout as a centred column on the app's ground.
 * On a wide screen the desktop shell (see ui/desktop.tsx) takes the whole window instead.
 */
const WebFrame = ({ children }: { children: ReactNode }) => {
  const t = useTheme()
  const desktop = useDesktop()
  const signedIn = useSession((s) => Boolean(s.session))
  const path = usePathname()
  // signed out on a desktop: onboarding lays itself out across the window; the other signed-out
  // pages (assistant consent, invite hand-off) stay a centred column
  if (Platform.OS !== 'web' || (desktop && (signedIn || path.startsWith('/onboarding')))) return <>{children}</>
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 520, borderLeftWidth: 1, borderRightWidth: 1, borderColor: t.border, overflow: 'hidden' }}>{children}</View>
    </View>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <WebFrame>
            <Root />
          </WebFrame>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
