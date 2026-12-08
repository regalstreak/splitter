import '../polyfill.ts'

import { DarkTheme, DefaultTheme, ThemeProvider as NavThemeProvider } from '@react-navigation/native'
import { StoreRegistryProvider } from '@livestore/react'
import * as SplashScreen from 'expo-splash-screen'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useMemo } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'

import { useSession } from '../lib/session.ts'
import { storeRegistry } from '../lib/stores.ts'
import { ThemeProvider, useTheme } from '../theme/index.tsx'
import { ToastHost } from '../ui/layout.tsx'

SplashScreen.preventAutoHideAsync().catch(() => {})

const Root = () => {
  const t = useTheme()
  const { ready, session, load } = useSession()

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
    const base = t.scheme === 'dark' ? DarkTheme : DefaultTheme
    return { ...base, colors: { ...base.colors, background: t.bg, card: t.bg, text: t.text, border: t.border, primary: t.accent } }
  }, [t])

  if (!ready) return null

  return (
    <NavThemeProvider value={navTheme}>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      <StoreRegistryProvider storeRegistry={storeRegistry}>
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
