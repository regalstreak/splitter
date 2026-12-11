import { userEvents, userTables } from '@splitter/schema'
import { Effect, Fiber, Stream } from 'effect'
import * as LocalAuthentication from 'expo-local-authentication'
import { Stack, type ErrorBoundaryProps } from 'expo-router'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, Platform, View } from 'react-native'

import { reconcileRemovedGroups, syncHintsWithGroups } from '../../lib/actions.ts'
import { api, useOnline } from '../../lib/api.ts'
import { GroupsHub, myGroups$, useHub } from '../../lib/hub.tsx'
import { NotifyPromptSheet, useAutoNotifyPrompt } from '../../features/notifyPrompt.tsx'
import { useInboxPull } from '../../lib/inbox.ts'
import { registerCategories, registerForPush, useNotificationRouting } from '../../lib/notifications'
import { usePrefs } from '../../lib/prefs.ts'
import { signOut } from '../../lib/auth.ts'
import { useMe } from '../../lib/session.ts'
import { useUserStore } from '../../lib/stores.ts'
import { useTheme } from '../../theme/index.tsx'
import { Mark } from '../../ui/art.tsx'
import { DesktopShell, desktopRouteOptions, desktopScreenLayout, useDesktop } from '../../ui/desktop.tsx'
import { Button, Text } from '../../ui/primitives.tsx'

/**
 * Anything that throws while the signed-in app renders (e.g. the offline database failing to open)
 * lands here instead of leaving an empty screen.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const t = useTheme()
  console.warn('app error', error)
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
      <Mark size={40} />
      <Text variant="heading" style={{ textAlign: 'center' }}>
        Something went wrong
      </Text>
      <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
        Your data is safe on this device. Reload to try again.
      </Text>
      <Button title="Reload" icon="refresh" onPress={() => (Platform.OS === 'web' ? location.reload() : retry())} />
    </View>
  )
}

const Loading = () => {
  const t = useTheme()
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator color="#8FB6FF" />
    </View>
  )
}

/** Everything that needs the user's LiveStore loaded. */
const SignedIn = ({ children }: { children: ReactNode }) => {
  const me = useMe()
  const userStore = useUserStore()
  const groups = userStore.useQuery(myGroups$)
  const loadedCount = useHub((s) => Object.values(s.groups).filter((g) => g.loaded).length)

  // First run on this account: write the profile into the (synced) user store.
  useEffect(() => {
    const profile = userStore.query(userTables.profile.where({ id: 'me' }).first())
    if (profile) return
    api
      .me()
      .then(({ user }) => {
        if (!userStore.query(userTables.profile.where({ id: 'me' }).first()))
          userStore.commit(userEvents.profileSet({ userId: user.id, name: user.name, upiVpa: user.upiVpa, email: user.email, currency: 'INR', at: Date.now() }))
      })
      .catch(() => {
        userStore.commit(userEvents.profileSet({ userId: me.userId, name: me.name, upiVpa: null, email: null, currency: 'INR', at: Date.now() }))
      })
  }, [userStore, me])

  // Push token (only re-asks if the user already granted permission) + one category per group.
  useEffect(() => {
    registerForPush(false).catch(() => {})
  }, [])
  useEffect(() => {
    registerCategories(groups.map((g) => ({ id: g.id, name: g.name }))).catch((e) => console.warn('categories', e))
  }, [groups])
  useEffect(() => {
    if (loadedCount > 0) syncHintsWithGroups()
  }, [loadedCount])

  useNotificationRouting()
  useInboxPull()
  // Explain split-from-notification before the OS asks, once the app has something to show.
  useAutoNotifyPrompt(true)

  // Groups we were removed from elsewhere disappear here too.
  useEffect(() => {
    reconcileRemovedGroups().catch(() => {})
  }, [])

  // Offline pill: follow the sync connection of the user store (works without any API calls).
  useEffect(() => {
    const fiber = Effect.runFork(
      userStore.networkStatus.changes.pipe(
        Stream.tap((s) => Effect.sync(() => useOnline.setState({ online: s.isConnected }))),
        Stream.runDrain,
      ),
    )
    return () => {
      Effect.runFork(Fiber.interrupt(fiber))
    }
  }, [userStore])

  return (
    <>
      {children}
      <GroupsHub />
    </>
  )
}

/** Optional Face ID / passcode lock. */
const LockGate = ({ children }: { children: ReactNode }) => {
  const t = useTheme()
  const enabled = usePrefs((s) => s.appLock)
  const [locked, setLocked] = useState(enabled)
  const unlock = async () => {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Splitter' })
    if (r.success) setLocked(false)
  }
  useEffect(() => {
    if (!enabled) return
    unlock()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') setLocked(true)
    })
    return () => sub.remove()
  }, [enabled])
  if (!enabled || !locked) return <>{children}</>
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 20, padding: 32 }}>
      <Mark size={48} />
      <Text variant="title" tone="accent">
        Splitter is locked
      </Text>
      <Button title="Unlock" onPress={unlock} />
      <Button title="Sign out" variant="ghost" onPress={() => signOut()} />
    </View>
  )
}

/** Deep links into a dialog route (e.g. /expense/new) still get Home underneath. */
export const unstable_settings = { initialRouteName: '(tabs)' }

const MODALS = ['expense/new', 'group/new', 'txn/new', 'group/[id]/settle', 'join/index']
const DETAILS = ['txn/[id]', 'group/[id]/settings', 'expense/[groupId]/[id]', 'join/[code]']

export default function AppLayout() {
  const t = useTheme()
  const desktop = useDesktop()
  const modal = { presentation: 'modal' as const, contentStyle: { backgroundColor: t.bg } }
  // desktop: dialogs over the current page; phone: native modals / pushes as before
  const optionsFor = (name: string) => (desktop ? (desktopRouteOptions(name) ?? undefined) : MODALS.includes(name) ? modal : undefined)
  return (
    <Suspense fallback={<Loading />}>
      <SignedIn>
        <LockGate>
          <DesktopShell>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }} screenLayout={desktop ? desktopScreenLayout : undefined}>
              <Stack.Screen name="(tabs)" />
              {[...MODALS, ...DETAILS].map((name) => (
                <Stack.Screen key={name} name={name} options={optionsFor(name)} />
              ))}
            </Stack>
          </DesktopShell>
          <NotifyPromptSheet />
        </LockGate>
      </SignedIn>
    </Suspense>
  )
}
