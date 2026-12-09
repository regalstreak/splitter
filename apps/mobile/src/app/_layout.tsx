import '../polyfill.ts'

import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider } from '@react-navigation/native'
import { StoreRegistryProvider } from '@livestore/react'
import { useFonts } from 'expo-font'
import * as SplashScreen from 'expo-splash-screen'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useMemo } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { completePendingWipes } from '../lib/auth.ts'
import { useSession } from '../lib/session.ts'
import { useRegistry } from '../lib/stores.ts'
import { ThemeProvider, useTheme } from '../theme/index.tsx'
import { ToastHost } from '../ui/layout.tsx'

SplashScreen.preventAutoHideAsync().catch(() => {})
// Erase offline data of accounts that signed out while their databases were still open.
completePendingWipes()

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

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(t.bg).catch(() => {})
  }, [t.bg])

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {})
  }, [ready])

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
        </Stack>
      </StoreRegistryProvider>
      <ToastHost />
    </NavThemeProvider>
  )
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <Root />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
