import { isValidVpa } from '@splitter/core'
import * as WebBrowser from 'expo-web-browser'
import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { api } from '../lib/api.ts'
import { API_URL, APP_SCHEME } from '../lib/config.ts'
import { useSession } from '../lib/session.ts'
import { KeyScope, useTheme, type KeyName } from '../theme/index.tsx'
import { Field, Mark } from '../ui/art.tsx'
import { Header, toast } from '../ui/layout.tsx'
import { fadeBody, rise } from '../ui/motion.ts'
import { Button, Input, Text } from '../ui/primitives.tsx'

const PAGES: { key: KeyName; title: string; body: string }[] = [
  { key: 'lime', title: 'Card swiped? Split it from the notification.', body: 'One tap sends it to your flat. No typing.' },
  { key: 'lilac', title: 'Your bank alerts become your spend log.', body: 'Connect Gmail or forward alerts. HDFC, Axis, ICICI, SBI and more.' },
  { key: 'coral', title: 'Only your share counts.', body: 'Split a ₹3,000 dinner four ways and you spent ₹750. Budgets agree.' },
]
const PAGE_MS = 4200

/** Story timer: one thin segment per page, the current one filling linearly. */
const Timer = ({ index, count }: { index: number; count: number }) => {
  const p = useSharedValue(0)
  useEffect(() => {
    p.value = 0
    p.value = withTiming(1, { duration: PAGE_MS, easing: Easing.linear })
  }, [index, p])
  const fill = useAnimatedStyle(() => ({ width: `${p.value * 100}%` }))
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden' }}>
          {i < index ? <View style={{ flex: 1, backgroundColor: '#FFFFFF' }} /> : i === index ? <Animated.View style={[{ height: 4, backgroundColor: '#FFFFFF' }, fill]} /> : null}
        </View>
      ))}
    </View>
  )
}

const Story = ({ onStart, google, onGoogle }: { onStart: () => void; google: boolean; onGoogle: () => void }) => {
  const insets = useSafeAreaInsets()
  const [page, setPage] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setPage((p) => (p + 1) % PAGES.length), PAGE_MS)
    return () => clearTimeout(timer)
  }, [page])
  const cur = PAGES[page]!
  return (
    <KeyScope k={cur.key}>
      <StoryPage page={page} insets={insets} setPage={setPage} onStart={onStart} google={google} onGoogle={onGoogle} />
    </KeyScope>
  )
}

const StoryPage = ({
  page,
  insets,
  setPage,
  onStart,
  google,
  onGoogle,
}: {
  page: number
  insets: { top: number; bottom: number }
  setPage: (n: number) => void
  onStart: () => void
  google: boolean
  onGoogle: () => void
}) => {
  const t = useTheme()
  const cur = PAGES[page]!
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Field key={`top-${page}`} kind="arcs" height={300} />
      <Field key={`bottom-${page}`} kind="arcs" height={260} style={{ top: undefined, bottom: 0, transform: [{ rotate: '180deg' }] }} />
      <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 24, gap: 18 }}>
        <Timer index={page} count={PAGES.length} />
        <View style={{ alignItems: 'center' }}>
          <Mark size={32} />
        </View>
      </View>
      {/* tap left / right halves to step through, like a story */}
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <Pressable accessibilityLabel="Previous" style={{ flex: 1 }} onPress={() => setPage(Math.max(0, page - 1))} />
        <Pressable accessibilityLabel="Next" style={{ flex: 2 }} onPress={() => setPage((page + 1) % PAGES.length)} />
        <View pointerEvents="none" style={{ position: 'absolute', left: 32, right: 32, top: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' }}>
          <Animated.View key={`t-${page}`} entering={rise(0, 48)}>
            <Text variant="title" tone="accent" style={{ textAlign: 'center' }}>
              {cur.title}
            </Text>
          </Animated.View>
          <Animated.View key={`b-${page}`} entering={fadeBody(800)}>
            <Text variant="body" tone="secondary" style={{ textAlign: 'center', marginTop: 16 }}>
              {cur.body}
            </Text>
          </Animated.View>
        </View>
      </View>
      <View style={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 16, gap: 10 }}>
        <Button testID="get-started" title="Get started" variant="white" onPress={onStart} />
        {google ? <Button title="Continue with Google" icon="logo-google" variant="secondary" onPress={onGoogle} /> : null}
      </View>
    </View>
  )
}

export default function Onboarding() {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const signIn = useSession((s) => s.signIn)
  const [step, setStep] = useState<'intro' | 'details'>('intro')
  const [name, setName] = useState('')
  const [vpa, setVpa] = useState('')
  const [busy, setBusy] = useState(false)
  const [google, setGoogle] = useState(false)

  useEffect(() => {
    // Google sign-in is only shown when the server has OAuth configured.
    api
      .health()
      .then((h) => setGoogle(h.googleConfigured))
      .catch(() => setGoogle(false))
  }, [])

  const create = async () => {
    if (!name.trim()) return toast('What should we call you?', 'alert-circle')
    if (vpa && !isValidVpa(vpa)) return toast('That UPI ID looks off (e.g. neil@okhdfc)', 'alert-circle')
    setBusy(true)
    try {
      const res = await api.signup({ name: name.trim(), upiVpa: vpa.trim() || undefined })
      await signIn({ token: res.token, userId: res.user.id, name: res.user.name })
    } catch (e) {
      toast((e as Error).message, 'alert-circle')
    } finally {
      setBusy(false)
    }
  }

  const withGoogle = async () => {
    const redirect = `${APP_SCHEME}://auth`
    const result = await WebBrowser.openAuthSessionAsync(`${API_URL}/auth/google/start?mode=signin&redirect=${encodeURIComponent(redirect)}`, redirect)
    if (result.type !== 'success') return
    const url = new URL(result.url)
    const token = url.searchParams.get('token')
    const userId = url.searchParams.get('userId')
    if (!token || !userId) return toast(url.searchParams.get('error') ?? 'Sign-in failed', 'alert-circle')
    await signIn({ token, userId, name: url.searchParams.get('name') ?? 'You' })
  }

  if (step === 'intro') return <Story onStart={() => setStep('details')} google={google} onGoogle={withGoogle} />

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Field kind="glow" height={420} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Header onBack={() => setStep('intro')} />
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: 24, paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }} keyboardShouldPersistTaps="handled">
          <Animated.View entering={rise(0, 48)}>
            <Text variant="display" tone="accent">
              What should we call you?
            </Text>
          </Animated.View>
          <Animated.View entering={fadeBody(500)}>
            <Text variant="body" tone="secondary" style={{ marginTop: 10 }}>
              Your friends see this name on shared bills.
            </Text>
          </Animated.View>
          <Animated.View entering={rise(2, 16, 200)} style={{ gap: 18, marginTop: 32 }}>
            <Input testID="name-input" label="Name" placeholder="Neil" value={name} onChangeText={setName} autoFocus autoCapitalize="words" returnKeyType="next" />
            <Input
              testID="vpa-input"
              label="UPI ID (optional)"
              placeholder="neil@okhdfc"
              value={vpa}
              onChangeText={setVpa}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              returnKeyType="go"
              onSubmitEditing={create}
              hint="Friends can pay you back in one tap from any UPI app."
            />
          </Animated.View>
          <View style={{ flex: 1 }} />
          <Button testID="create-account" title="Create account" onPress={create} loading={busy} style={{ marginTop: 28 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}
