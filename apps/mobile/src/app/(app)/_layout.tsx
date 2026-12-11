import { userEvents } from '@splitter/schema'
import * as LocalAuthentication from 'expo-local-authentication'
import { Stack, type ErrorBoundaryProps } from 'expo-router'
import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, Platform, View } from 'react-native'

import { reconcileRemovedGroups, syncHintsWithGroups } from '../../lib/actions.ts'
import { api } from '../../lib/api.ts'
import { commitUser, openData, persistNow, syncNow, useData, userSmall } from '../../lib/data.ts'
import { rescueOldChanges } from '../../lib/rescue'
import { toast } from '../../ui/layout.tsx'
import { GroupsHub, useHub, useMyGroups } from '../../lib/hub.tsx'
import { NotifyPromptSheet, useAutoNotifyPrompt } from '../../features/notifyPrompt.tsx'
import { useInboxPull } from '../../lib/inbox.ts'
import { registerCategories, registerForPush, useNotificationRouting } from '../../lib/notifications'
import { usePrefs } from '../../lib/prefs.ts'
import { signOut } from '../../lib/auth.ts'
import { useMe } from '../../lib/session.ts'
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

/** Keeps my data in sync with the server while signed in. */
const useDataSync = (userId: string, ready: boolean) => {
  useEffect(() => {
    if (!ready) return
    let firstDone = false
    const run = () =>
      syncNow().then(() => {
        if (firstDone) return
        firstDone = true
        // first launch on this account: fill in the profile from the account
        if (userSmall().loaded && !userSmall().profile)
          api
            .me()
            .then(({ user }) => {
              if (!userSmall().profile) commitUser(userEvents.profileSet({ userId: user.id, name: user.name, upiVpa: user.upiVpa, email: user.email, currency: 'INR', at: Date.now() }))
            })
            .catch(() => {})
        // changes stuck in the old sync engine on this phone are sent now (once)
        rescueOldChanges(userId).catch((e) => console.warn('rescue failed', e))
      })
    run()
    let active = AppState.currentState === 'active'
    const sub = AppState.addEventListener('change', (s) => {
      active = s === 'active'
      if (active) run()
      else persistNow()
    })
    const onHide = () => persistNow()
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.addEventListener('pagehide', onHide)
    const timer = setInterval(() => active && run(), 10_000)
    return () => {
      sub.remove()
      clearInterval(timer)
      if (Platform.OS === 'web' && typeof window !== 'undefined') window.removeEventListener('pagehide', onHide)
    }
  }, [userId, ready])
  // a change the server refused is dropped; say so instead of failing silently
  const rejected = useData((s) => s.rejected)
  const [seen, setSeen] = useState(0)
  useEffect(() => {
    if (rejected.length > seen) {
      const last = rejected[rejected.length - 1]!
      toast(`Couldn’t save that change: ${last.error}`, 'alert-circle')
      setSeen(rejected.length)
    }
  }, [rejected, seen])
}

/** Opens this account's on-device data (fast: only small tables are read), then the app. */
const SignedIn = ({ children }: { children: ReactNode }) => {
  const me = useMe()
  const ready = useData((s) => s.ready && s.userId === me.userId)
  const [failed, setFailed] = useState<Error | null>(null)
  useEffect(() => {
    openData(me.userId).catch((e) => setFailed(e as Error))
  }, [me.userId])
  if (failed) throw failed
  if (!ready) return <Loading />
  return <SignedInReady>{children}</SignedInReady>
}

/** Everything that needs my data. */
const SignedInReady = ({ children }: { children: ReactNode }) => {
  const me = useMe()
  useDataSync(me.userId, true)
  const groups = useMyGroups()
  const loadedCount = useHub((s) => Object.values(s.groups).filter((g) => g.loaded).length)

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
