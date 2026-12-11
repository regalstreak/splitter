/**
 * "Split from the notification" prompt: a bottom sheet that shows what a Splitter push looks like
 * (a bank alert with Split / Personal buttons) before asking the OS for permission, so the system
 * dialog arrives with context instead of cold.
 *
 * Opened from anywhere with `openNotifyPrompt()`; `useAutoNotifyPrompt()` opens it by itself a
 * few times, spaced out, while notifications are off. Phone app only (web has no push).
 */
import { Ionicons } from '@expo/vector-icons'
import * as Notifications from 'expo-notifications'
import { useEffect, useState } from 'react'
import { Linking, Modal, Platform, Pressable, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { create } from 'zustand'

import { kv } from '../lib/prefs.ts'
import { registerForPush } from '../lib/notifications'
import { fonts, radius, useTheme } from '../theme/index.tsx'
import { Field, Mark } from '../ui/art.tsx'
import { toast } from '../ui/layout.tsx'
import { fadeBody, rise } from '../ui/motion.ts'
import { Button, Text } from '../ui/primitives.tsx'

const SHOWN = 'notifyPrompt.shown' // { count, at }
const MAX_AUTO = 3
const AUTO_GAP_MS = 3 * 864e5

type Sheet = { open: boolean; onDone?: (granted: boolean) => void }
const useSheet = create<Sheet>(() => ({ open: false }))

export const openNotifyPrompt = (onDone?: (granted: boolean) => void) => useSheet.setState({ open: true, onDone })
// dev: open it from the console / automation
if (__DEV__) (globalThis as { __openNotifyPrompt?: () => void }).__openNotifyPrompt = () => openNotifyPrompt()

/** Opens the prompt on its own: notifications off, at most 3 times, 3 days apart. */
export const useAutoNotifyPrompt = (ready: boolean) => {
  useEffect(() => {
    if (Platform.OS === 'web' || !ready) return
    let cancelled = false
    const timer = setTimeout(async () => {
      const perm = await Notifications.getPermissionsAsync().catch(() => null)
      if (cancelled || !perm || perm.status === 'granted') return
      const shown = kv.get<{ count: number; at: number }>(SHOWN, { count: 0, at: 0 })
      if (shown.count >= MAX_AUTO || Date.now() - shown.at < AUTO_GAP_MS) return
      kv.set(SHOWN, { count: shown.count + 1, at: Date.now() })
      openNotifyPrompt()
    }, 1500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [ready])
}

// ---- the graphic ---------------------------------------------------------------------------

const ACTIONS: { icon: keyof typeof Ionicons.glyphMap; label: string; primary?: boolean }[] = [
  { icon: 'people', label: 'Split with Flatmates', primary: true },
  { icon: 'git-branch-outline', label: 'Split…' },
  { icon: 'person-outline', label: 'Personal' },
]

/**
 * A lock-screen slice: flow wallpaper, the time, one Splitter notification and its action
 * buttons, then the result of tapping the first one. Everything rises in order, once.
 */
export const NotificationPreview = ({ height = 360 }: { height?: number }) => {
  const t = useTheme()
  const dark = t.scheme === 'dark'
  const glass = dark ? 'rgba(28,28,30,0.82)' : 'rgba(255,255,255,0.86)'
  const glassBorder = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'
  const onGlass = dark ? '#FFFFFF' : '#0B0B0C'
  const onGlassDim = dark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.55)'

  return (
    <View style={{ height, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: t.bg }}>
      <Field height={height} />
      <View style={{ flex: 1, padding: 14, paddingTop: 18, gap: 8 }}>
        <Animated.View entering={rise(0, 24)} style={{ alignItems: 'center', marginBottom: 6 }}>
          <Text style={{ fontFamily: fonts.display, fontSize: 40, lineHeight: 44, color: '#FFFFFF', letterSpacing: -0.5 }}>9:41</Text>
        </Animated.View>

        {/* the notification */}
        <Animated.View
          entering={rise(1, 32, 150)}
          style={{ backgroundColor: glass, borderRadius: 20, borderWidth: 1, borderColor: glassBorder, padding: 12, flexDirection: 'row', gap: 10 }}
        >
          <View style={{ width: 38, height: 38, borderRadius: 9, backgroundColor: dark ? '#000' : '#fff', alignItems: 'center', justifyContent: 'center' }}>
            <Mark size={26} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ flex: 1, fontFamily: fonts.textBold, fontSize: 14, color: onGlass }}>₹1,240 at Swiggy</Text>
              <Text style={{ fontSize: 12, color: onGlassDim }}>now</Text>
            </View>
            <Text style={{ fontSize: 13.5, lineHeight: 18, color: onGlass }}>HDFC card ··4521. Dinner with Flatmates again?</Text>
          </View>
        </Animated.View>

        {/* its buttons, as the system shows them on a long press */}
        <View style={{ backgroundColor: glass, borderRadius: 16, borderWidth: 1, borderColor: glassBorder, overflow: 'hidden' }}>
          {ACTIONS.map((a, i) => (
            <Animated.View
              key={a.label}
              entering={rise(i + 2, 16, 250)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: 14,
                height: 42,
                borderTopWidth: i ? 1 : 0,
                borderTopColor: glassBorder,
                backgroundColor: a.primary ? t.accentSoft : 'transparent',
              }}
            >
              <Text style={{ flex: 1, fontSize: 14.5, color: a.primary ? t.accent : onGlass, fontFamily: a.primary ? fonts.textBold : fonts.text }}>
                {a.label}
              </Text>
              <Ionicons name={a.icon} size={17} color={a.primary ? t.accent : onGlassDim} />
            </Animated.View>
          ))}
        </View>

        {/* what that tap does */}
        <Animated.View entering={fadeBody(1500)} style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 8, marginTop: 4, paddingHorizontal: 14, height: 36, borderRadius: radius.pill, backgroundColor: t.ink }}>
          <Ionicons name="checkmark-circle" size={16} color={t.accent} />
          <Text style={{ fontSize: 13.5, color: t.onInk, fontFamily: fonts.textBold }}>Split with Flatmates · your share ₹413</Text>
        </Animated.View>
      </View>
    </View>
  )
}

// ---- the sheet -----------------------------------------------------------------------------

export const NotifyPromptSheet = () => {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const { open, onDone } = useSheet()
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    if (!open || Platform.OS === 'web') return
    Notifications.getPermissionsAsync()
      .then((p) => setBlocked(p.status === 'denied' && !p.canAskAgain))
      .catch(() => {})
  }, [open])

  const close = (granted: boolean) => {
    useSheet.setState({ open: false, onDone: undefined })
    onDone?.(granted)
  }

  const turnOn = async () => {
    if (blocked) {
      Linking.openSettings()
      close(false)
      return
    }
    setBusy(true)
    try {
      const r = await registerForPush(true)
      if (r.status === 'granted') toast('Notifications on. One tap to split.', 'checkmark-circle')
      else toast('Notifications are off. You can turn them on in Settings.', 'information-circle')
      close(r.status === 'granted')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal visible={open} transparent animationType="slide" statusBarTranslucent onRequestClose={() => close(false)}>
      <View style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
        <Pressable accessibilityLabel="Close" onPress={() => close(false)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.overlay }} />
        <View
          style={{
            width: '100%',
            maxWidth: 480,
            backgroundColor: t.bgElevated,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            padding: 16,
            paddingBottom: 16 + insets.bottom,
            gap: 18,
          }}
        >
          <View style={{ alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: t.borderStrong }} />
          {open ? <NotificationPreview /> : null}
          <View style={{ gap: 8, paddingHorizontal: 4 }}>
            <Text variant="title">Split it from the notification</Text>
            <Text variant="body" tone="secondary">
              When a bank alert arrives, Splitter sends one notification. Tap <Text style={{ fontFamily: fonts.textBold }}>Split with</Text> and it’s
              added to the group, without opening the app.
            </Text>
          </View>
          <View style={{ gap: 8 }}>
            <Button title={blocked ? 'Open Settings' : 'Turn on notifications'} icon="notifications" loading={busy} onPress={turnOn} />
            <Button title="Not now" variant="ghost" onPress={() => close(false)} />
          </View>
        </View>
      </View>
    </Modal>
  )
}
