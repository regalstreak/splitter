import { userEvents, userTables } from '@splitter/schema'
import { Effect, Fiber, Stream } from 'effect'
import * as LocalAuthentication from 'expo-local-authentication'
import { Stack } from 'expo-router'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, View } from 'react-native'

import { reconcileRemovedGroups, syncHintsWithGroups } from '../../lib/actions.ts'
import { api, useOnline } from '../../lib/api.ts'
import { GroupsHub, myGroups$, useHub } from '../../lib/hub.tsx'
import { registerCategories, registerForPush, useNotificationRouting } from '../../lib/notifications.ts'
import { usePrefs } from '../../lib/prefs.ts'
import { signOut } from '../../lib/auth.ts'
import { useMe } from '../../lib/session.ts'
import { useUserStore } from '../../lib/stores.ts'
import { useTheme } from '../../theme/index.tsx'
import { Mark } from '../../ui/art.tsx'
import { Button, Text } from '../../ui/primitives.tsx'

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

export default function AppLayout() {
  const t = useTheme()
  const modal = { presentation: 'modal' as const, contentStyle: { backgroundColor: t.bg } }
  return (
    <Suspense fallback={<Loading />}>
      <SignedIn>
        <LockGate>
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="expense/new" options={modal} />
            <Stack.Screen name="group/new" options={modal} />
            <Stack.Screen name="txn/new" options={modal} />
            <Stack.Screen name="group/[id]/settle" options={modal} />
            <Stack.Screen name="join/index" options={modal} />
          </Stack>
        </LockGate>
      </SignedIn>
    </Suspense>
  )
}
